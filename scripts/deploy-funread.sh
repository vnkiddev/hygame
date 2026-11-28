#!/usr/bin/env bash
# Deploy funread.vnkid.dev (thư mục funread/ — trò Bé Đọc Vui) lên máy chủ LAN.
#
#     bash scripts/deploy-funread.sh
#
# Trang tĩnh, chạy bằng funread/serve.py dưới PM2 (tên "funread", cổng 6016),
# cloudflared đã trỏ funread.vnkid.dev về cổng đó.
#
# Cả game nằm trong một file index.html (serve.py gửi no-cache), nên không cần gắn ?v=.
set -euo pipefail

SERVER=${SERVER:-192.168.102.15}
SSH_USER=${SSH_USER:-tnt}
SSH_PASS=${SSH_PASS:-1}
DIR=$(cd "$(dirname "$0")/.." && pwd)/funread
SSH="sshpass -p $SSH_PASS ssh -o StrictHostKeyChecking=no $SSH_USER@$SERVER"

sshpass -p "$SSH_PASS" rsync -az --delete --exclude .port \
	-e "ssh -o StrictHostKeyChecking=no" "$DIR/" "$SSH_USER@$SERVER:~/apps/funread/"

$SSH "
  set -e
  cd ~/apps/funread
  # serve.py thêm header Cache-Control; khởi động lại để nạp bản mới của chính nó
  pm2 delete funread >/dev/null 2>&1 || true
  pm2 start python3 --name funread --interpreter none -- \$HOME/apps/funread/serve.py \$(cat .port 2>/dev/null || echo 6016) >/dev/null
  pm2 save >/dev/null 2>&1 || true
  sleep 1
  curl -fsS -o /dev/null http://localhost:\$(cat .port 2>/dev/null || echo 6016)/
"
echo "✅ funread.vnkid.dev đã cập nhật"
