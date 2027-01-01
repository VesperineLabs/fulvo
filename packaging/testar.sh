#!/bin/bash
# Abre o Fulvo numa tela virtual, envia uma requisição GET e confere se a resposta veio com status 200.
# Uso: xvfb-run -a dbus-run-session -- packaging/testar.sh URL PROGRAMA [ARGUMENTOS]
# Serve para máquina de teste sem chaveiro: os dados ficam sem criptografia, numa pasta temporária.
set -uo pipefail
url=$1; shift
pasta=$(mktemp -d); export FULVO_DATA="$pasta/dados.json" WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS=1
# O AppImage abre o programa num processo filho: por isso fecha o grupo todo, e espera acabar.
fechar() {
  [ -n "${P:-}" ] || return 0
  kill -- "-$P" 2>/dev/null
  for _ in $(seq 20); do kill -0 -- "-$P" 2>/dev/null || return 0; sleep 0.5; done
  kill -9 -- "-$P" 2>/dev/null; sleep 1
}
falhou() { echo "::error::$1"; fechar; exit 1; }
abrir() {
  setsid "$@" & P=$!
  for _ in $(seq 40); do
    W=$(xdotool search --onlyvisible --name '^Fulvo$' 2>/dev/null | tail -1)
    [ -n "$W" ] && [ -s "$FULVO_DATA" ] && { sleep 3; return; }
    kill -0 $P 2>/dev/null || falhou "O Fulvo fechou ao abrir."
    sleep 1
  done
  falhou "O Fulvo não abriu."
}
abrir "$@"
fechar
# Troca o endereço da requisição de exemplo que fica aberta.
python3 - "$FULVO_DATA" "$url" <<'PY' || falhou "Não consegui preparar a requisição."
import json, sys
d = json.load(open(sys.argv[1]))
r = next(i for i in d["items"] if i["id"] == d["active"])
r["url"], r["params"], d["history"] = sys.argv[2], [], []
json.dump(d, open(sys.argv[1], "w"))
PY
abrir "$@"
xdotool windowfocus "$W"; xdotool key ctrl+Return
for _ in $(seq 20); do
  sleep 1
  python3 - "$FULVO_DATA" <<'PY' && { fechar; echo "Abriu e recebeu 200 de $url"; exit 0; }
import json, sys
sys.exit(not any(h.get("status") == 200 for h in json.load(open(sys.argv[1]))["history"]))
PY
done
python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["history"])' "$FULVO_DATA"
falhou "A requisição para $url não voltou com status 200."
