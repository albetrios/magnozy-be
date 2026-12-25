#!/usr/bin/env bash
# Mac: double-click this file to start the Mockgram test kit (a Terminal window opens).
# The same as: bash setup/start.sh
cd "$(dirname "$0")" || exit 1
bash setup/start.sh start
rc=$?
if [[ $rc -eq 0 && -t 0 ]]; then # open the website when it is ready
  web="$(sed -n 's/^export KIT_WEB_URL="\(.*\)"$/\1/p' setup/kit.env 2>/dev/null)"
  [[ -n "$web" ]] && open "$web"
fi
if [[ -t 0 ]]; then
  echo
  read -r -n 1 -p "Press any key to close this window. " _
  echo
fi
exit $rc
