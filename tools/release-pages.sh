#!/bin/sh
# 构建 dist/ 并发布到 Cloudflare Pages（项目 "inkwave"）。需要一次性执行 `npx wrangler login`。
# 用法：tools/release-pages.sh
set -e
cd "$(dirname "$0")/.."
python3 tools/build-dist.py
STAGE=$(mktemp -d /private/tmp/inkwave-pages.XXXXXX)
# Pages 会提供该文件夹中的所有内容：排除 Vercel 链接文件
rsync -a --exclude '.vercel' --exclude 'vercel.json' dist/ "$STAGE/"
# 每次访问都获取新模块（重新验证；未变更的文件以低开销的 304 返回）
printf '/*\n  Cache-Control: public, max-age=0, must-revalidate\n' > "$STAGE/_headers"
# 从暂存文件夹运行，避免加载到仓库级的 wrangler 配置
cd "$STAGE"
npx --yes wrangler@4 pages project create inkwave --production-branch main --force 2>&1 | tail -2 || true
npx --yes wrangler@4 pages deploy . --force --project-name inkwave --branch main --commit-dirty=true
