import json

import httpx
import pytest

from data_agent import DataAgent


def test_search_adds_verified_contract_and_underlying_names_without_reordering():
    rows = [
        {'security':'CO1<index>', 'description':"Generic 1st 'CO' Future (CME)"},
        {'security':'CO1<cmdty>', 'description':"Generic 1st 'CO' Future (ICE)"},
        {'security':'SPX<index>', 'description':'S&P 500'},
    ]
    reference = {
        'CO1 Index': {'FUT_CUR_GEN_TICKER':'COX26','CURR_GENERIC_FUTURES_SHORT_NAME':'HOUSING BOSTON Nov26'},
        'CO1 Comdty': {'FUT_CUR_GEN_TICKER':'COF7','CURR_GENERIC_FUTURES_SHORT_NAME':'BRENT CRUDE FUTR Jan27'},
        'COX26 Index': {'UNDL_SPOT_TICKER':'SPCSBOS'},
        'COF7 Comdty': {},
        'SPCSBOS Index': {'LONG_COMP_NAME':'S&P Cotality Case-Shiller Boston Home Price NSA Index'},
        'SPX Index': {'LONG_COMP_NAME':'S&P 500 Index'},
    }
    calls = []
    def provider(request):
        calls.append(request)
        if request.url.path.endswith('/instrument-search'):
            return httpx.Response(200,json={'data':{'results':rows}})
        assert request.url.path.endswith('/bdp')
        assert request.headers['X-Service-Key']=='test-key'
        body=json.loads(request.content)
        assert len(body['securities'])<=10
        return httpx.Response(200,json={'data':{ticker:reference.get(ticker,{}) for ticker in body['securities']}})
    with httpx.Client(transport=httpx.MockTransport(provider)) as client:
        result=DataAgent('https://pool.example','test-key',client=client).search('CO1')
    assert [row['security'] for row in result['results']]==[row['security'] for row in rows]
    assert result['results'][0]['description']=="Generic 1st 'CO' Future (CME) · HOUSING BOSTON Nov26; underlying S&P Cotality Case-Shiller Boston Home Price NSA Index"
    assert result['results'][1]['description']=="Generic 1st 'CO' Future (ICE) · BRENT CRUDE FUTR Jan27"
    assert result['results'][2]['description']=='S&P 500 Index'
    assert len(calls)==4


@pytest.mark.parametrize('failure', ['timeout', 'status', 'invalid_json', 'bad_envelope'])
def test_optional_name_lookup_failure_preserves_original_search_results(failure):
    rows=[{'security':'CO1<index>', 'description':"Generic 1st 'CO' Future (CME)"}]
    def provider(request):
        if request.url.path.endswith('/instrument-search'):
            return httpx.Response(200,json={'data':{'results':rows}})
        if failure=='timeout':
            raise httpx.ReadTimeout('SECRET upstream details',request=request)
        if failure=='status':
            return httpx.Response(503,text='SECRET upstream details')
        if failure=='invalid_json':
            return httpx.Response(200,text='SECRET invalid json')
        return httpx.Response(200,json={'data':[]})
    with httpx.Client(transport=httpx.MockTransport(provider)) as client:
        result=DataAgent('https://pool.example','SECRET',client=client).search('CO1')
    assert result=={'results':rows}


def test_partial_metadata_keeps_verified_contract_without_guessing_commodity_underlying():
    from instrument_names import enrich_search_names
    calls=[]
    def reference(tickers, fields):
        calls.append(tickers)
        if tickers==['CO1 Comdty']:
            return {'CO1 Comdty':{'FUT_CUR_GEN_TICKER':'COF7','CURR_GENERIC_FUTURES_SHORT_NAME':'BRENT CRUDE FUTR Jan27'}}
        return {'COF7 Comdty':{'UNDL_SPOT_TICKER':'MYSTERY'}}
    rows=[{'security':'CO1<cmdty>', 'description':"Generic 1st 'CO' Future (ICE)"}]
    result=enrich_search_names(rows,reference)
    assert len(calls)==2
    assert result[0]['description']=="Generic 1st 'CO' Future (ICE) · BRENT CRUDE FUTR Jan27"
    assert rows[0]['description']=="Generic 1st 'CO' Future (ICE)"
