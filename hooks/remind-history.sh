#!/usr/bin/env bash
# AfterAgent hook: warn when no history log exists for today.
cat > /dev/null
today=$(date +%F)
if ! ls "${GEMINI_PROJECT_DIR:-.}"/history/"$today"_*.md >/dev/null 2>&1; then
  echo '{"systemMessage":"No history log for today. Use the write-history skill."}'
fi
exit 0
