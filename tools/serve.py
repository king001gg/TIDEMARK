#!/usr/bin/env python3
"""TIDEMARK 开发/局域网服务器：从仓库根目录提供静态文件，监听 0.0.0.0（局域网内其他机器可访问）。

每个响应都带有 `Cache-Control: no-cache`，因此浏览器每次加载模块都会重新验证（通过 Last-Modified
完成开销很小的 304），绝不会把新的 main.js 与过期的缓存模块混用——而普通的 `python -m http.server`
不发送缓存头，浏览器会对 ES 模块应用启发式缓存。

用法：python3 tools/serve.py [port=8490] [--dir <root>]
"""
import http.server
import os
import socket
import sys
from functools import partial

port = int(sys.argv[1]) if len(sys.argv) > 1 and sys.argv[1].isdigit() else 8490
root = sys.argv[sys.argv.index('--dir') + 1] if '--dir' in sys.argv else os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm',
        '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.webp': 'image/webp',
    }

    def end_headers(self):
        self.send_header('Cache-Control', 'no-cache')
        super().end_headers()

    def log_message(self, fmt, *args):   # 安静模式：仅输出错误
        if args and str(args[1] if len(args) > 1 else '').startswith(('4', '5')):
            super().log_message(fmt, *args)


class Server(http.server.ThreadingHTTPServer):
    address_family = socket.AF_INET6
    daemon_threads = True

    def handle_error(self, request, client_address):
        # 浏览器取消下载（关闭标签页、刷新）是正常现象——不要为此输出 traceback
        import sys as _s
        if isinstance(_s.exc_info()[1], (BrokenPipeError, ConnectionResetError)):
            return
        super().handle_error(request, client_address)

    def server_bind(self):
        # 双栈：在同一个套接字上同时支持 IPv6 + IPv4，因此 http://localhost 和 http://<局域网 IP> 都可访问
        try:
            self.socket.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 0)
        except (AttributeError, OSError):
            pass
        super().server_bind()


def lan_ips():
    ips = set()
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(('10.255.255.255', 1))
        ips.add(s.getsockname()[0])
        s.close()
    except OSError:
        pass
    return sorted(ips)


if __name__ == '__main__':
    httpd = Server(('::', port), partial(Handler, directory=root))
    print(f'TIDEMARK serving {root}')
    print(f'  this machine : http://localhost:{port}')
    for ip in lan_ips():
        print(f'  your network : http://{ip}:{port}')
    sys.stdout.flush()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
