"""Bloomberg-ranked instrument lookup with a durable PostgreSQL query cache.

Only central-provider results supply verified names. Catalog search is an
outage fallback, never a source of guessed instruments or reordered live hits.
"""
from concurrent.futures import Future
import threading
import time

from psycopg.types.json import Jsonb

from instrument_names import normalize_security


WARNING = 'Bloomberg instrument search unavailable; showing saved results where available.'


class InstrumentResolver:
    def __init__(self, history, agent, clock=time.time):
        self.history, self.agent, self.clock = history, agent, clock
        self._lock = threading.Lock()
        self._inflight = {}
        with history.connect() as c:
            c.execute('SELECT pg_advisory_xact_lock(7314907002)')
            c.execute("""
                CREATE TABLE IF NOT EXISTS instrument_search_cache (
                    query TEXT PRIMARY KEY, items JSONB NOT NULL,
                    expires DOUBLE PRECISION NOT NULL)
            """)

    def search(self, query, *, quick=False):
        if not isinstance(query, str) or len(query) > 64:
            raise ValueError('Instrument search query must be at most 64 characters')
        cleaned = ' '.join(query.split())
        if len(cleaned) < 2:
            return {'ok': True, 'items': []}
        key = ('quick-v1:' if quick else 'names-v2:') + cleaned.casefold()
        with self._lock:
            future = self._inflight.get(key)
            owner = future is None
            if owner:
                future = self._inflight[key] = Future()
        if not owner:
            return future.result()
        try:
            result = self._search(key, cleaned, quick)
            future.set_result(result)
            return result
        except BaseException as exc:
            future.set_exception(exc)
            raise
        finally:
            with self._lock:
                del self._inflight[key]

    def _search(self, key, query, quick):
        stale = None
        raw = None
        cache_available = True
        try:
            with self.history.connect() as c:
                alternate = ('names-v2:' if quick else 'quick-v1:') + query.casefold()
                records = dict((name,(items,expires)) for name,items,expires in c.execute(
                    'SELECT query,items,expires FROM instrument_search_cache WHERE query IN (%s,%s)',
                    (key,alternate)))
                row = records.get(key)
                alternate_row = records.get(alternate)
                if alternate_row and alternate_row[1] > self.clock():
                    if quick:
                        return {'ok': True, 'items': alternate_row[0], 'cached': True}
                    raw = [{'security':item['ticker'],'description':item['name']} for item in alternate_row[0]]
            if row:
                stale, expires = row
                if expires > self.clock():
                    return {'ok': True, 'items': stale, 'cached': True, **({'enrich': bool(stale)} if quick else {})}
        except Exception:
            cache_available = False
        try:
            if quick:
                data = self.agent.search_raw(query)
            elif raw is not None:
                data = {'results': self.agent.enrich_search(raw)}
            else:
                data = self.agent.search(query)
            if not isinstance(data, dict) or not isinstance(data.get('results'), list):
                raise ValueError('Invalid search response')
            items = []
            for row in data['results'][:10]:
                if not isinstance(row, dict) or not isinstance(row.get('security'), str):
                    raise ValueError('Invalid instrument')
                ticker = normalize_security(row['security'])
                name = row.get('description')
                if not ticker or not isinstance(name, str):
                    raise ValueError('Invalid instrument')
                items.append({'ticker': ticker, 'name': name.strip()})
        except Exception:
            if stale:
                return {'ok': True, 'items': stale, 'cached': True, 'warning': WARNING}
            try:
                items = self.history.instruments(query)[:10]
            except Exception:
                items = []
            return {'ok': True, 'items': items, 'cached': True, 'warning': WARNING}
        try:
            now = self.clock()
            with self.history.connect() as c:
                c.execute(
                    'INSERT INTO instrument_search_cache (query,items,expires) VALUES (%s,%s,%s) '
                    'ON CONFLICT(query) DO UPDATE SET items=excluded.items,expires=excluded.expires',
                    (key, Jsonb(items), now + (86400 if items else 300)))
                if not quick:
                    c.cursor().executemany(
                        'INSERT INTO instrument_catalog (ticker,name,selected_at) VALUES (%s,%s,%s) '
                        'ON CONFLICT(ticker) DO UPDATE SET name=excluded.name '
                        "WHERE excluded.name<>''",
                        [(item['ticker'], item['name'], now) for item in items if item['name']])
        except Exception:
            cache_available = False
        result = {'ok': True, 'items': items, 'cached': False}
        if quick and items:
            result['enrich'] = True
        if not cache_available:
            result['warning'] = 'Instrument cache unavailable; results may need to be searched again.'
        return result
