"""Servidor local para a bancada do navegador (só 127.0.0.1).

Serve a raiz do projeto (para usar o mesmo lib/ da extensão) com os cabeçalhos de
isolamento (COOP/COEP) que a extensão também usa, para o WASM rodar com threads.
Também recebe os resultados da página (POST /api/salvar) e grava em resultados/<motor>/.

  python scripts/servidor_navegador.py
  abra http://127.0.0.1:8765/tests/asr-benchmark/navegador/
"""
import functools
import http.server
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from importar_navegador import salvar  # noqa: E402

PROJETO = Path(__file__).resolve().parents[3]
PORTA = 8765
ORIGEM = f"http://127.0.0.1:{PORTA}"


class Manipulador(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map,
                      ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm",
                      ".json": "application/json", ".html": "text/html; charset=utf-8",
                      ".csv": "text/csv; charset=utf-8", ".ogg": "audio/ogg", ".opus": "audio/ogg"}

    def end_headers(self):
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def _responder(self, codigo, corpo):
        dados = json.dumps(corpo, ensure_ascii=False).encode("utf-8")
        self.send_response(codigo)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(dados)))
        self.end_headers()
        self.wfile.write(dados)

    def do_POST(self):
        # Só a própria página da bancada pode gravar (outro site aberto no navegador não)
        if self.path != "/api/salvar":
            return self._responder(404, {"erro": "não encontrado"})
        if self.headers.get("Origin") != ORIGEM:
            return self._responder(403, {"erro": "origem não permitida"})
        try:
            tamanho = int(self.headers.get("Content-Length", "0"))
            if not 0 < tamanho <= 5 * 1024 * 1024:
                raise ValueError("tamanho inválido")
            pasta, n = salvar(json.loads(self.rfile.read(tamanho).decode("utf-8")))
            self._responder(200, {"ok": True, "salvos": n, "pasta": str(pasta)})
        except Exception as erro:  # noqa: BLE001
            self._responder(400, {"erro": str(erro)})


if __name__ == "__main__":
    servidor = http.server.ThreadingHTTPServer(("127.0.0.1", PORTA),
                                               functools.partial(Manipulador, directory=str(PROJETO)))
    print(f"Servindo {PROJETO}")
    print(f"Abra: {ORIGEM}/tests/asr-benchmark/navegador/   (Ctrl+C para parar)")
    servidor.serve_forever()
