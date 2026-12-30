"""Local-only IMAP + SMTP fixtures. No external account, network or Android device required."""
import os, subprocess as sp, tempfile, pathlib, socketserver, ssl, threading
import email, email.policy
state={'INBOX':1, 'Archive':0,'Drafts':0,'Team':1}
class SMTP(socketserver.StreamRequestHandler):
    def handle(self):
        def tell(x): self.wfile.write((x+'\r\n').encode('ascii'))
        tell('220 localhost ESMTP')
        recipients=[]
        while True:
            cmd=self.rfile.readline().decode('ascii').strip()
            if not cmd:break
            if cmd.startswith('EHLO'):
                tell('250-localhost');tell('250 AUTH PLAIN LOGIN')
            elif cmd.startswith('AUTH PLAIN'):tell('235 Authenticated')
            elif cmd.startswith('MAIL FROM:'):tell('250 OK')
            elif cmd.startswith('RCPT TO:'):recipients.append(cmd);tell('250 OK')
            elif cmd=='DATA':
                tell('354 OK');data=b''
                while True:
                    l=self.rfile.readline()
                    if not l or l==b'.\r\n':break
                    data+=l
                mail=email.message_from_bytes(data,policy=email.policy.default)
                assert len(recipients)==3 and 'hidden@example.org' not in data.decode('ascii') and mail.get('Bcc') is None
                assert mail['Subject']=='测试发信' and mail.get_payload(1).get_payload(decode=True)==b'trial'
                state['smtp']=True
                tell('250 OK')
            elif cmd=='QUIT':tell('221 BYE');break
            else:tell('500 unexpected command')
root=pathlib.Path(__file__).resolve().parents[1]
class TestServer(socketserver.StreamRequestHandler):
    def handle(self):
        def send(data):
            self.wfile.write((data+'\r\n').encode('ascii'))
        try:
            send('* OK [CAPABILITY '+capabilities+'] Test')
        except (ssl.SSLError,OSError):
            return
        while True:
            data=self.rfile.readline().decode().strip()
            if not data:break
            tag,cmd,*rest=data.split()
            cmd=cmd.upper()
            print(cmd,(' '.join(rest) if cmd in ('FETCH','UID','STORE') else ''),flush=True)
            if cmd=='CAPABILITY':send('* CAPABILITY '+capabilities)
            elif cmd=='LOGIN':pass
            elif cmd=='LIST':
                for label,kind in [('INBOX',''),('Archive','\\Archive'),('Drafts','\\Drafts'),('Team','')]:
                    send('* LIST ('+kind+') "/" "'+label+'"')
            elif cmd=='SEARCH':
                if 'SUBJECT' in data:state['searched']=True
                if state[folder]: send('* SEARCH 1')
                else:send('* SEARCH')
            elif cmd=='APPEND':
                length=int(data.split('{')[-1].split('}')[0]);send('+ Ready')
                content=self.rfile.read(length)
                self.rfile.readline()
                assert 'Drafts' in data and 'Draft' in data and b'multipart/mixed' in content
                state['draft']=True
            elif cmd=='COPY':
                assert capabilities=='IMAP4rev1 UIDPLUS'
                dest=rest[-1].strip('"')
                assert state[folder]==1 and dest!=folder
                state[dest]=1
                state['copied']=True
            elif cmd=='UID' and rest[0].upper()=='EXPUNGE':
                assert capabilities=='IMAP4rev1 UIDPLUS' and state.pop('copied') and rest[1]=='17'
                state[folder]=0
                send('* 1 EXPUNGE')
            elif cmd=='EXPUNGE':
                raise AssertionError('Unscoped expunge')
            elif cmd=='MOVE':
                assert 'MOVE' in capabilities
                dest=rest[-1].strip('"')
                assert state[folder]==1 and dest!=folder
                state[folder]=0;state[dest]=1
                send('* 1 EXPUNGE')
            elif cmd=='UID' and 'BODY.PEEK[]<0.6144>' in data:
                raw='Content-Type: text/plain; charset=UTF-8\r\n\r\nThis is a preview.'
                send('* 1 FETCH (UID 17 BODY[]<0> {'+str(len(raw))+'}')
                send(raw+')')
            elif cmd=='UID' and rest[0].upper()=='FETCH':
                send('* 1 FETCH (UID 17 FLAGS (\\Flagged))')
            elif cmd in ('SELECT','EXAMINE'):
                send('* FLAGS (\\Seen \\Flagged)')
                folder=rest[0].strip('"')
                send('* '+str(state[folder])+' EXISTS')
                send('* 0 RECENT')
                send('* OK [UIDVALIDITY 101] Good')
                send(tag+' OK [READ-WRITE] selected')
                continue
            elif cmd=='FETCH' and 'ENVELOPE' in data:
                send('* 1 FETCH (UID 17 FLAGS () INTERNALDATE "17-Feb-2026 08:00:00 +0800" RFC822.SIZE 128 ENVELOPE ("Tue, 17 Feb 2026 08:00:00 +0800" "=?UTF-8?B?5L2g5aW9?=" (("Test" NIL "sample" "example.org")) NIL NIL NIL NIL NIL NIL "<a@example.org>"))')
            elif cmd=='FETCH' and 'BODYSTRUCTURE' in data:
                send('* 1 FETCH (BODYSTRUCTURE (("TEXT" "PLAIN" ("CHARSET" "UTF-8") NIL NIL "7BIT" 16 1 NIL NIL NIL)("APPLICATION" "OCTET-STREAM" ("NAME" "demo.txt") NIL NIL "BASE64" 12 NIL ("ATTACHMENT" ("FILENAME" "demo.txt")) NIL) "MIXED" ("BOUNDARY" "f1") NIL NIL))')
            elif cmd=='FETCH' and 'BODY.PEEK[1]' in data:
                send('* 1 FETCH (BODY[1]<0> {16}\r\nHello from test.)')
            elif cmd=='FETCH' and 'BODY.PEEK[2]' in data:
                send('* 1 FETCH (BODY[2]<0> {12}\r\nbG9jYWwhISE=)')
            elif cmd=='FETCH' and 'HEADER' in data:
                hdr='Content-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: 7bit\r\n\r\n'
                section=data.split('[')[1].split(']')[0]
                send('* 1 FETCH (BODY['+section+'] {'+str(len(hdr))+'}\r\n'+hdr+')')
            elif cmd=='FETCH':send('* 1 FETCH (UID 17 FLAGS ())')
            elif cmd=='STORE':
                if folder=='Team':
                    send(tag+' NO Flag update rejected')
                    continue
                if '-FLAGS' in data and '\\Seen' in data:state['unread']=True
                if '+FLAGS' in data and '\\Seen' in data:state['read']=True
                if '\\Deleted' in data:
                    assert state.get('copied')
                    send('* 1 FETCH (FLAGS (\\Seen \\Flagged \\Deleted))')
                else:send('* 1 FETCH (FLAGS (\\Seen \\Flagged))')
            elif cmd=='LOGOUT':
                send('* BYE closing')
                send(tag+' OK logout');break
            elif cmd not in ('NOOP','CLOSE','CHECK'):
                send(tag+' BAD no');continue
            send(tag+' OK success')
class Server(socketserver.ThreadingTCPServer):
    daemon_threads=True
    def get_request(self):
        s,a=super().get_request()
        return ctx.wrap_socket(s,server_side=True),a
with tempfile.TemporaryDirectory() as folder:
    p=pathlib.Path(folder)
    def run(*a):
        sp.run(list(map(str,a)),check=True,cwd=p,timeout=65)
    run('openssl','req','-x509','-newkey','rsa:2048','-nodes','-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost','-keyout','test.key','-out','test.crt','-days','2')
    run('keytool','-importcert','-noprompt','-alias','loopback','-file','test.crt','-keystore','test.p12','-storepass','testonly')
    ctx=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.load_cert_chain(p/'test.crt',p/'test.key')
    cp=os.pathsep.join(str(f) for f in (root/'libs').glob('*.jar'))
    run('java','-m','jdk.compiler/com.sun.tools.javac.Main','-cp',cp,'-d',p,*[root/'app/src/main/java/io/localmail/huemail'/name for name in ['Mailbox.java','MailRules.java','MailSnapshot.java','SessionPolicy.java']],root/'tests/Loopback.java',root/'tests/OfflineTest.java')
    run('java','-cp',cp+os.pathsep+'.','io.localmail.huemail.OfflineTest')
    with Server(('127.0.0.1',0),TestServer) as server, Server(('127.0.0.1',0),SMTP) as smtp:
        threading.Thread(target=smtp.serve_forever,daemon=True).start()
        threading.Thread(target=server.serve_forever,daemon=True).start()
        for capabilities in ('IMAP4rev1 MOVE UIDPLUS','IMAP4rev1 UIDPLUS','IMAP4rev1'):
            print('Fixture',capabilities,flush=True)
            state.clear()
            state.update({'INBOX':1, 'Archive':0,'Drafts':0,'Team':1})
            run('java','-Djavax.net.ssl.trustStore=test.p12','-Djavax.net.ssl.trustStorePassword=testonly','-cp',cp+os.pathsep+'.','io.localmail.huemail.Loopback',server.server_address[1],smtp.server_address[1],capabilities)
            assert state['smtp'] and state['draft'] and state['searched'] and state['read'] and state['unread']
        smtp.shutdown()
        server.shutdown()
