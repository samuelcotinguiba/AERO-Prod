#!/usr/bin/env python3
"""Sobe o Aero na rede local e verifica tudo (só biblioteca padrão do Python).

    python3 app.py                 sobe web, API e worker, verifica e mostra o endereço para o celular
    python3 app.py --verificar     sobe, verifica, desliga e sai com erro se algo falhar
    python3 app.py --completo      também roda o typecheck e os testes antes de subir
    python3 app.py --banco-env     usa o DATABASE_URL do .env em vez do Postgres local do Docker
    python3 app.py --ip 10.0.0.5   escolhe o endereço da rede na mão

O .env não é lido nem alterado aqui: os endereços são trocados só nos processos que este script abre.
"""
import argparse
import http.cookiejar
import json
import os
import shutil
import signal
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent
LOGS = ROOT / ".logs"
WEB_PORT, API_PORT = 3000, 4000
LOCAL_DB = "postgres://aero:aero@localhost:5433/aero"
# Conta de teste do seed (só existe no banco local).
TEST_EMAIL, TEST_PASSWORD = "teste@aero.local", "Teste-Aero-123!"

processes: dict[str, subprocess.Popen] = {}
failures: list[str] = []


def check(name: str, ok: bool, detail: str = "") -> bool:
    print(f"  {'✓' if ok else '✗'} {name}{f' · {detail}' if detail else ''}", flush=True)
    if not ok:
        failures.append(name)
    return ok


def die(message: str):
    print(f"\n✗ {message}", file=sys.stderr)
    sys.exit(1)


def lan_ip() -> str:
    """Endereço deste computador na rede. O connect em UDP não envia nada, só escolhe a interface."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        try:
            s.connect(("192.0.2.1", 9))
            return s.getsockname()[0]
        except OSError:
            die("Sem rede. Conecte o computador ao Wi-Fi ou passe --ip.")


def port_open(port: int, host: str = "localhost") -> bool:
    try:
        with socket.create_connection((host, port), timeout=1):
            return True
    except OSError:
        return False


def run(title: str, cmd: list[str], env: dict) -> bool:
    log = LOGS / f"{title}.log"
    with log.open("w") as out:
        code = subprocess.run(cmd, cwd=ROOT, env=env, stdout=out, stderr=subprocess.STDOUT).returncode
    return check(title, code == 0, "" if code == 0 else f"veja {log.relative_to(ROOT)}")


def code_checks(env: dict):
    """Typecheck e testes não dependem um do outro: rodam ao mesmo tempo."""
    with ThreadPoolExecutor(2) as pool:
        pool.submit(run, "typecheck", ["npm", "run", "typecheck"], env)
        pool.submit(run, "testes", ["npx", "vitest", "run"], env)


def start(name: str, cmd: list[str], env: dict):
    with (LOGS / f"{name}.log").open("w") as out:
        # Grupo próprio: ao sair, encerra também os processos filhos do npm.
        processes[name] = subprocess.Popen(
            cmd, cwd=ROOT, env=env, stdin=subprocess.DEVNULL, stdout=out, stderr=subprocess.STDOUT, start_new_session=True
        )


def stop_all():
    for sig in (signal.SIGTERM, signal.SIGKILL):
        for p in processes.values():
            try:
                os.killpg(p.pid, sig)
            except (ProcessLookupError, PermissionError):
                pass
        deadline = time.time() + 5
        while time.time() < deadline and any(p.poll() is None for p in processes.values()):
            time.sleep(0.2)


def wait_until(name: str, test, seconds: int) -> bool:
    deadline = time.time() + seconds
    while time.time() < deadline:
        if processes[name].poll() is not None:
            break
        if test():
            return check(f"{name} no ar", True)
        time.sleep(1)
    check(f"{name} no ar", False, f"veja .logs/{name}.log")
    tail = (LOGS / f"{name}.log").read_text(errors="replace").splitlines()[-15:]
    print("\n".join(f"      {line[:300]}" for line in tail))
    return False


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class Client:
    """Navegador mínimo: guarda cookies e não segue redirecionamentos."""

    def __init__(self, base: str):
        self.base = base
        self.opener = urllib.request.build_opener(
            urllib.request.ProxyHandler({}), NoRedirect, urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar())
        )

    def request(self, path: str, body: dict | None = None, timeout: int = 90):
        """Devolve (status, cabeçalhos, texto); status 0 quando não houve resposta."""
        req = urllib.request.Request(
            self.base + path,
            data=json.dumps(body).encode() if body is not None else None,
            headers={"Origin": self.base, "Content-Type": "application/json"} if body is not None else {},
        )
        try:
            with self.opener.open(req, timeout=timeout) as res:
                return res.status, res.headers, res.read().decode(errors="replace")
        except urllib.error.HTTPError as e:
            return e.code, e.headers, e.read().decode(errors="replace")
        except OSError as e:
            return 0, {}, str(e)


def screens() -> list[str]:
    """Telas do app com endereço fixo (sem [id]); as de login, em (auth), são testadas à parte."""
    app = ROOT / "apps/web/app"
    folders = [p.parent.relative_to(app).parts for p in app.rglob("page.tsx")]
    return sorted("/" + "/".join(f) for f in folders if not any(part[0] in "([@_" for part in f))


def verify(base: str, local_db: bool):
    print("\nVerificando pelo endereço da rede")
    visitor = Client(base)
    status, headers, _ = visitor.request("/")
    check("sem login, manda para /entrar", status in (307, 308) and "/entrar" in headers.get("location", ""), f"HTTP {status}")
    status, _, _ = visitor.request("/entrar")
    check("tela de login abre", status == 200, f"HTTP {status}")
    status, _, _ = visitor.request("/api/meta/auth")
    check("web conversa com a API", status == 200, f"HTTP {status}")
    status, _, _ = visitor.request("/api/me")
    check("API recusa quem não entrou", status == 401, f"HTTP {status}")

    if not local_db:
        print("  – login não testado: a conta de teste só existe no banco local")
        return
    user = Client(base)
    status, _, _ = user.request("/api/auth/sign-in/email", {"email": TEST_EMAIL, "password": TEST_PASSWORD})
    if not check("login com a conta de teste", status == 200, f"HTTP {status}"):
        print("      Se a conta não existir, crie com o seed no banco local (docs/desenvolvimento.md).")
        return
    status, _, text = user.request("/api/sites")
    check("lista de sites (API + banco)", status == 200, f"HTTP {status}")
    for path in screens():
        status, headers, _ = user.request(path)
        # Uma tela pode só encaminhar para outra; voltar para o login é erro.
        moved = status in (307, 308) and "/entrar" not in headers.get("location", "")
        check(f"tela {path}", status == 200 or moved, f"HTTP {status}")


def main():
    parser = argparse.ArgumentParser(description="Sobe o Aero na rede local e verifica tudo.")
    parser.add_argument("--verificar", action="store_true", help="verifica, desliga e sai")
    parser.add_argument("--completo", action="store_true", help="roda typecheck e testes antes")
    parser.add_argument("--banco-env", action="store_true", help="usa o DATABASE_URL do .env")
    parser.add_argument("--ip", help="endereço deste computador na rede")
    args = parser.parse_args()

    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))
    LOGS.mkdir(exist_ok=True)
    ip = args.ip or lan_ip()
    base = f"http://{ip}:{WEB_PORT}"

    print("Preparando")
    for tool in ("node", "npm", "docker"):
        if not shutil.which(tool):
            die(f"{tool} não encontrado.")
    if not (ROOT / ".env").exists():
        die("Falta o .env (veja README.md).")
    if not (ROOT / "node_modules").is_dir():
        die("Faltam as dependências: rode npm install.")
    for port in (WEB_PORT, API_PORT):
        if port_open(port) or port_open(port, ip):
            die(f"A porta {port} já está em uso. Feche o outro npm run dev ou app.py antes.")

    plain = dict(os.environ)
    if not run("docker", ["docker", "compose", "up", "-d", "--wait"], plain):
        die("Postgres e Redis não subiram. O Docker Desktop está aberto?")

    # O que já está no ambiente vale mais que o .env (regra do node --env-file).
    env = {
        **plain,
        "BETTER_AUTH_URL": base,
        "WEB_ORIGIN": base,
        "API_URL": f"http://localhost:{API_PORT}",
        "PORT": str(API_PORT),
        # Na rede o login é sempre obrigatório.
        "AUTH_OPTIONAL": "",
        "NEXT_PUBLIC_DEMO": "",
    }
    if not args.banco_env:
        env["DATABASE_URL"] = LOCAL_DB
        if not run("migracoes", ["npm", "run", "db:migrate"], env):
            die("As migrações falharam.")
    elif not run("banco", ["npm", "run", "db:status"], env):
        die("O banco do .env não respondeu. Se for Supabase free, o projeto pode estar pausado.")

    if args.completo:
        code_checks(plain)

    print("\nSubindo (a primeira vez demora um pouco)")
    start("api", ["npm", "run", "dev", "-w", "@aero/api"], env)
    start("worker", ["npm", "run", "dev", "-w", "@aero/worker"], env)
    # -H com o IP: o Next só libera os arquivos de desenvolvimento para o endereço em que subiu.
    start("web", ["npm", "run", "dev", "-w", "apps/web", "--", "-H", ip], env)
    api = Client(f"http://localhost:{API_PORT}")
    up = [
        wait_until("api", lambda: api.request("/health", timeout=3)[0] == 200, 90),
        wait_until("worker", lambda: "worker up" in (LOGS / "worker.log").read_text(errors="replace"), 60),
        wait_until("web", lambda: port_open(WEB_PORT, ip), 90),
    ]
    if not all(up):
        die("Nem tudo subiu.")

    verify(base, local_db=not args.banco_env)
    print(f"\n{'✓ Tudo certo' if not failures else '✗ Falhou: ' + ', '.join(failures)}")
    if args.verificar:
        sys.exit(1 if failures else 0)

    print(f"\n  Abra no celular (mesmo Wi-Fi) e no computador:  {base}")
    if not args.banco_env:
        print(f"  Conta de teste: {TEST_EMAIL} / {TEST_PASSWORD}")
    print("  Logs em .logs/ · Ctrl+C desliga tudo", flush=True)
    while True:
        for name, p in processes.items():
            if p.poll() is not None:
                die(f"{name} parou (veja .logs/{name}.log).")
        time.sleep(2)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\nDesligando…")
    finally:
        stop_all()
