"""Start the real FRH HTTP/OmniMesh server with an offline provider fixture."""
import copy
import json
import os
from pathlib import Path
import sys
import tempfile
import threading
sys.path.insert(0, os.environ['FRH_SOURCE_DIR'])
from route_hunter_runner import _resolve_env_placeholders
from unified_router import UnifiedRouter, RouterHTTPServer
config = json.loads((Path(os.environ['FRH_SOURCE_DIR']) / 'routes.json').read_text())
env = {'MASTER_ROUTER_KEY':'integration-test-key', 'OPENROUTER_API_KEY':'fixture-only',
       'ROUTER_OMNIMESH_ENABLED':'true'}
reply = {'id':'fixture','object':'chat.completion','created':1,'model':'fixture',
         'choices':[{'index':0,'message':{'role':'assistant','content':'Lokale Fixture-Antwort'},'finish_reason':'stop'}]}
def transport(url, payload, token, timeout):
    assert token == 'fixture-only'
    return 200, reply, None
with tempfile.TemporaryDirectory() as d:
    router = UnifiedRouter(_resolve_env_placeholders(copy.deepcopy(config)), Path(d) / 'db.sqlite', env=env, transport=transport)
    server = RouterHTTPServer(('127.0.0.1', 0), router)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    print(server.server_port, flush=True)
    sys.stdin.readline()
    server.shutdown(); server.server_close(); thread.join()
