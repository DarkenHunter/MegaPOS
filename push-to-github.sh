#!/usr/bin/env bash
# Push Spice Route POS to your GitHub — run this INSIDE the pos-app folder.
# 1) Create an EMPTY repo on github.com (no README/gitignore — you already have them)
# 2) Replace YOUR-USERNAME and YOUR-REPO below (or run: ./push-to-github.sh yourname yourrepo)
set -e
USER_NAME="${1:-YOUR-USERNAME}"
REPO="${2:-YOUR-REPO}"
git init -b main 2>/dev/null || true
git add -A
git -c user.name="$USER_NAME" -c user.email="$USER_NAME@users.noreply.github.com" commit -m "Spice Route POS: offline-first restaurant POS + management system" || true
git remote add origin "https://github.com/$USER_NAME/$REPO.git" 2>/dev/null || git remote set-url origin "https://github.com/$USER_NAME/$REPO.git"
git push -u origin main
echo "✔ Live at https://github.com/$USER_NAME/$REPO"
