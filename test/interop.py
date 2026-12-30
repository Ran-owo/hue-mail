"""Run a real ImapFlow -> JavaMail -> ImapFlow -> JavaMail exchange on loopback TLS."""
import hashlib
import os
from pathlib import Path
import re
import socketserver
import ssl
import subprocess
import tempfile
import threading

ROOT = Path(__file__).resolve().parents[1]
ANDROID = ROOT / "android"
PACKAGE = "io.localmail.huemail"
J = ANDROID / "app/src/main/java" / PACKAGE.replace(".", "/")


class Fixture(socketserver.StreamRequestHandler):
    def send(self, line):
        self.wfile.write(line.encode() + b"\r\n")

    def fetch(self, args):
        requested, _, fields = args.partition(" ")
        for i, raw in enumerate(self.server.log, 1):
            if not any(int(a.split(":")[0]) <= i <= int(a.split(":")[-1])
                       for a in requested.replace("*", str(len(self.server.log))).split(",")):
                continue
            prefix = f"* {i} FETCH (UID {i} RFC822.SIZE {len(raw)}"
            if "BODY" in fields:
                start = "<0>" if "<0." in fields else ""
                self.send(prefix + f" BODY[]{start} {{{len(raw)}}}")
                self.wfile.write(raw)
                self.send(")")
            else:
                self.send(prefix + ")")

    def handle(self):
        caps = "IMAP4rev1 UIDPLUS NAMESPACE"
        self.send(f"* OK [CAPABILITY {caps}] loopback")
        while line := self.rfile.readline():
            tag, cmd, *rest = line.decode().strip().split(" ", 2)
            args = rest[0] if rest else ""
            cmd = cmd.upper()
            self.server.commands.append(cmd if cmd == "LOGIN" else cmd + " " + args)
            log = self.server.log
            status = ""
            if cmd == "CAPABILITY":
                self.send("* CAPABILITY " + caps)
            elif cmd == "NAMESPACE":
                self.send('* NAMESPACE (("" "/")) NIL NIL')
            elif cmd in ("LIST", "LSUB"):
                if args.endswith(' ""'):
                    self.send(f'* {cmd} (\\Noselect) "/" ""')
                elif self.server.created and ("*" in args or "%" in args or "HueMail-Sync" in args):
                    self.send(f'* {cmd} () "/" "HueMail-Sync"')
            elif cmd == "CREATE":
                assert "HueMail-Sync" in args and not self.server.created
                self.server.created = True
            elif cmd == "EXAMINE":
                assert self.server.created and "HueMail-Sync" in args
                self.send("* FLAGS (\\Seen)")
                self.send(f"* {len(log)} EXISTS")
                self.send("* 0 RECENT")
                self.send("* OK [UIDVALIDITY 1234] valid")
                self.send(f"* OK [UIDNEXT {len(log)+1}] next")
                status = "[READ-ONLY] "
            elif cmd == "STATUS":
                self.send(f'* STATUS "HueMail-Sync" (MESSAGES {len(log)} UIDNEXT {len(log)+1} UIDVALIDITY 1234)')
            elif cmd == "APPEND":
                assert self.server.created and "HueMail-Sync" in args
                size = re.search(r"\{(\d+)(\+?)\}$", args)
                if not size[2]:
                    self.send("+ Ready")
                raw = self.rfile.read(int(size[1]))
                assert self.rfile.read(2) == b"\r\n"
                assert b"X-HueSync: 1" in raw and b"test-only" not in raw
                log.append(raw)
                status = f"[APPENDUID 1234 {len(log)}] "
            elif cmd == "UID" and args.upper().startswith("FETCH "):
                self.fetch(args[6:].upper())
            elif cmd == "FETCH":
                self.fetch(args.upper())
            elif cmd == "LOGOUT":
                self.send("* BYE EOF")
                self.send(tag + " OK logout")
                return
            elif cmd not in ("LOGIN", "CLOSE", "NOOP", "CHECK", "SUBSCRIBE", "UNSELECT"):
                self.server.unexpected.append(cmd)
                self.send(tag + " BAD Unsupported")
                continue
            self.send(tag + " OK " + status + cmd)


def main(tmp):
    def run(*cmd, **opts):
        subprocess.run([str(s) for s in cmd], cwd=tmp, check=True, timeout=60, **opts)

    jar = Path(os.getenv("JSON_JAR", tmp / "json.jar")).resolve()
    if "JSON_JAR" not in os.environ:
        run("curl", "-fsSL", "https://repo.maven.apache.org/maven2/org/json/json/20250517/json-20250517.jar", "-o", jar)
    if hashlib.sha256(jar.read_bytes()).hexdigest() != "3ea61b2a06e31edf1c91134fe9106b0ebb16628be169f3db75bc7a2b06b45796":
        raise ValueError("Expected org.json 20250517")
    cp = os.pathsep.join(map(str, [*sorted((ANDROID / "libs").glob("*.jar")), jar, tmp]))
    run("java", "-m", "jdk.compiler/com.sun.tools.javac.Main", "-encoding", "UTF-8", "-cp", cp, "-d", tmp,
        *[J / (name + ".java") for name in "Mailbox MailRules MailSnapshot Deadline SyncTransport HueSync ImapSyncTransport".split()],
        ANDROID / "tests/HueSyncInterop.java")
    run("openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", 1, "-subj", "/CN=localhost",
        "-addext", "subjectAltName=DNS:localhost,IP:127.0.0.1", "-keyout", "key.pem", "-out", "test.crt", stderr=subprocess.DEVNULL)
    run("keytool", "-importcert", "-noprompt", "-alias", "local", "-file", "test.crt", "-keystore", "test.p12", "-storepass", "testonly")
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.load_cert_chain(tmp / "test.crt", tmp / "key.pem")
    with socketserver.ThreadingTCPServer(("127.0.0.1", 0), Fixture) as srv:
        port = srv.server_address[1]
        srv.daemon_threads = True
        srv.commands, srv.unexpected, srv.log, srv.created = [], [], [], False
        srv.socket = ctx.wrap_socket(srv.socket, server_side=True)
        threading.Thread(target=srv.serve_forever, daemon=True).start()

        def desktop(phase):
            run("node", ROOT / "test/interop.ts", phase, port, tmp / "desktop.db",
                env={**os.environ, "NODE_EXTRA_CA_CERTS": str(tmp / "test.crt")})

        def android(phase):
            run("java", "-Djavax.net.ssl.trustStore=test.p12", "-Djavax.net.ssl.trustStorePassword=testonly",
                "-cp", cp, PACKAGE + ".HueSyncInterop", phase, port, tmp / "mobile.json")
        try:
            desktop("seed")
            assert len(srv.log) == 4
            android("edit")
            assert len(srv.log) == 9
            desktop("receive")
            android("verify")
            assert len(srv.log) == 10 and not srv.unexpected
            print("HueSync v1 TLS round trip passed. 10 APPENDs, 4 independent sessions.")
        except Exception:
            print("\n".join(srv.commands[-35:]))
            raise
        finally:
            srv.shutdown()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as folder:
        main(Path(folder))
