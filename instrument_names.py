"""Verified search names, including the contract and underlying of generic futures."""
import re


def normalize_security(value):
    raw = re.sub(r'\s+', ' ', value.strip())
    raw = re.sub(r'<([a-z-]+)>$', r' \1', raw, flags=re.IGNORECASE)
    stem, separator, marker = raw.rpartition(' ')
    suffixes = {'cmdty':'Comdty', 'crncy':'Curncy', 'prfd':'Pfd', 'm-mkt':'M-Mkt'}
    if separator:
        suffix = suffixes.get(marker.lower(), marker.capitalize())
        return f'{stem.rstrip()} {suffix}'
    return raw


def _text(value):
    return ' '.join(value.split()) if isinstance(value, str) else ''


def _security(value, default_sector):
    value = _text(value)
    if not value:
        return ''
    if re.search(r'(?:<| )(?:index|equity|cmdty|comdty|crncy|curncy|corp|govt|pfd|prfd|mtge|muni|m-mkt)>?$', value, re.IGNORECASE):
        return normalize_security(value)
    return f'{value} {default_sector}' if default_sector else ''


def enrich_search_names(rows, reference):
    """Preserve search ranking and use only names returned by the provider.

    `reference` is a best-effort batched lookup: unavailable metadata is {}.
    Generic tickers remain unchanged; contract names only clarify their identity.
    """
    if not rows or any(not isinstance(row, dict) or not isinstance(row.get('security'), str) or not isinstance(row.get('description'), str) for row in rows):
        return rows
    tickers = [normalize_security(row['security']) for row in rows]
    details = reference(tickers, ['LONG_COMP_NAME', 'FUT_CUR_GEN_TICKER', 'CURR_GENERIC_FUTURES_SHORT_NAME'])
    contracts = {}
    for ticker, row in zip(tickers, rows):
        description = _text(row.get('description')).lower()
        if description.startswith('generic ') and 'future' in description:
            contract = _security(details.get(ticker, {}).get('FUT_CUR_GEN_TICKER'), ticker.rsplit(' ', 1)[-1])
            if contract:
                contracts[ticker] = contract
    contract_details = reference(list(dict.fromkeys(contracts.values())), ['NAME', 'UNDL_SPOT_TICKER']) if contracts else {}
    underlying = {}
    for ticker, contract in contracts.items():
        # A bare spot ticker does not identify a commodity's market sector.
        # Index and currency futures have a matching underlying market sector.
        sector = contract.rsplit(' ', 1)[-1]
        spot = _security(contract_details.get(contract, {}).get('UNDL_SPOT_TICKER'), sector if sector in ('Index', 'Curncy') else '')
        if spot:
            underlying[ticker] = spot
    underlying_details = reference(list(dict.fromkeys(underlying.values())), ['LONG_COMP_NAME', 'NAME']) if underlying else {}
    results = []
    for ticker, row in zip(tickers, rows):
        name = _text(row.get('description'))
        metadata = details.get(ticker, {})
        if ticker in contracts:
            contract = contracts[ticker]
            contract_name = _text(metadata.get('CURR_GENERIC_FUTURES_SHORT_NAME')) or _text(contract_details.get(contract, {}).get('NAME'))
            if contract_name:
                name += ' · ' + contract_name
            spot = underlying_details.get(underlying.get(ticker), {})
            spot_name = _text(spot.get('LONG_COMP_NAME')) or _text(spot.get('NAME'))
            if spot_name:
                name += '; underlying ' + spot_name
        else:
            name = _text(metadata.get('LONG_COMP_NAME')) or name
        results.append({**row, 'description':name})
    return results
