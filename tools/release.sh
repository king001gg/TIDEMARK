#!/bin/sh
# 重新构建 dist/ 并部署到 Vercel 项目 "inkwave"（生产环境）。仅在要求部署时运行。
set -e
cd "$(dirname "$0")/.."
python3 tools/build-dist.py
cd dist && vercel deploy --prod --yes
