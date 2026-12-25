#!/usr/bin/env bash
# Mac: double-click this file to stop the Mockgram test kit. Your test data is kept.
# The same as: bash setup/start.sh stop      (to also delete the data: bash setup/start.sh stop --wipe)
cd "$(dirname "$0")" || exit 1
bash setup/start.sh stop
rc=$?
if [[ -t 0 ]]; then
  echo
  read -r -n 1 -p "Press any key to close this window. " _
  echo
fi
exit $rc
