// отладка: STARTTLS + LOGIN на 143
import net from 'node:net';
import tls from 'node:tls';

const s = net.connect({ host: 'localhost', port: 143 }, () => {
  let buf = '';
  let upgraded = false;
  s.on('data', (c) => {
    buf += c.toString();
    process.stdout.write('RAW: ' + JSON.stringify(buf) + '\n');
    if (!upgraded && buf.includes('T1 OK')) {
      upgraded = true;
      s.removeAllListeners('data');
      const t = tls.connect({ socket: s, rejectUnauthorized: false }, () => {
        console.log('TLS handshake OK, шлю LOGIN');
        t.write('T2 LOGIN "russkie-umelcy@stroycrm-pro.ru" "mailpass1"\r\n');
      });
      t.on('error', (e) => console.log('TLS CLIENT ERROR:', e.message));
      t.on('data', (d) => process.stdout.write('TLS DATA: ' + JSON.stringify(d.toString()) + '\n'));
      buf = '';
    }
  });
  s.on('error', (e) => console.log('NET ERROR:', e.message));
  s.write('T1 STARTTLS\r\n');
});
setTimeout(() => { console.log('finish'); process.exit(0); }, 6000);