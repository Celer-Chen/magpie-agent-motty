#!/usr/bin/env sh
set -eu

REPO='github:Celer-Chen/magpie-agent-motty'
SOURCE=${1-}
if [ -z "$SOURCE" ]; then
  case $0 in
    -*|sh|*/sh|bash|*/bash|dash|*/dash|zsh|*/zsh|ksh|*/ksh|ash|*/ash)
      SOURCE=$REPO
      ;;
    *)
      SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
      SOURCE=$SCRIPT_DIR
      ;;
  esac
fi
if [ ! -d "$SOURCE" ]; then
  case $SOURCE in
    github:*|https://github.com/*) ;;
    *)
      echo "Plugin source directory does not exist: $SOURCE" >&2
      exit 2
      ;;
  esac
fi

if command -v magpie >/dev/null 2>&1; then
  MAGPIE=$(command -v magpie)
elif [ -x '/Applications/magpie.app/Contents/MacOS/magpie' ]; then
  MAGPIE='/Applications/magpie.app/Contents/MacOS/magpie'
else
  echo 'magpie not found on PATH (nor /Applications/magpie.app). Install Magpie first.' >&2
  exit 1
fi

printf 'Installing Motty plugin from %s ...\n' "$SOURCE"
"$MAGPIE" plugin add "$SOURCE"
printf '%s\n' 'Installed. In Magpie, select a model for Motty and wait for the sync status before reopening Motty.'
