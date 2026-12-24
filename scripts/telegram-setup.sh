#!/usr/bin/env bash
# Connect the van's Telegram chat: finds the chat, sends a test message and
# stores both values as GitHub Actions secrets. The token is never displayed.
set -euo pipefail

for tool in curl jq gh; do
  command -v "$tool" >/dev/null || { echo "Please install $tool first." >&2; exit 1; }
done

read -rsp "Bot token from @BotFather (stays hidden): " token
echo
token="$(printf '%s' "$token" | tr -d '[:space:]')"
[[ "$token" =~ ^[0-9]+:[A-Za-z0-9_-]+$ ]] || { echo "That does not look like a bot token." >&2; exit 1; }

# Pass the URL through stdin so the token does not appear in the process list.
api() {
  local method="$1"
  shift
  printf 'url = "https://api.telegram.org/bot%s/%s"\n' "$token" "$method" | curl -sS --max-time 20 --config - "$@"
}

updates="$(api getUpdates)"
if [[ "$(jq -r '.ok' <<<"$updates")" != "true" ]]; then
  echo "Telegram said: $(jq -r '.description // "unknown error"' <<<"$updates")" >&2
  exit 1
fi

chats="$(jq -r '[.result[] | (.message // .my_chat_member // .channel_post // empty).chat]
  | unique_by(.id)[] | "\(.id)\t\(.title // .first_name // "chat")"' <<<"$updates")"
if [[ -z "$chats" ]]; then
  echo "No chat found yet. Add the bot to the chat, write /start there, then run this again." >&2
  exit 1
fi

echo "Chats the bot can see:"
awk -F'\t' '{ printf "  %d) %s\n", NR, $2 }' <<<"$chats"
read -rp "Which number should get the messages? " choice
[[ "$choice" =~ ^[0-9]+$ ]] || { echo "Please enter a number." >&2; exit 1; }
chat_id="$(awk -F'\t' -v n="$choice" 'NR == n { print $1 }' <<<"$chats")"
[[ -n "$chat_id" ]] || { echo "That number is not in the list." >&2; exit 1; }

result="$(api sendMessage --data-urlencode "chat_id=$chat_id" --data-urlencode "text=🚐 Eigernordvan ist verbunden. Änderungen aus der Web-App erscheinen ab dem nächsten Deploy hier.")"
if [[ "$(jq -r '.ok' <<<"$result")" != "true" ]]; then
  echo "Telegram said: $(jq -r '.description // "unknown error"' <<<"$result")" >&2
  exit 1
fi

printf '%s' "$token" | gh secret set TELEGRAM_BOT_TOKEN
printf '%s' "$chat_id" | gh secret set TELEGRAM_CHAT_ID
echo "Done. The test message is in the chat. Notifications start with the next deploy."
