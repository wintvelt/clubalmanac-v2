#!/bin/sh
# WP43 §A3: één run van de service op de Macserver, gestart door de
# LaunchAgent (com.clubalmanac.faces). Start eerst de dienst van Apple
# `container` (doet niets als die al draait), dan de image met de twee
# omgevingsvariabelen uit een bestand buiten de repo.
#
# Eén run tegelijk (invariant 8): launchd start de taak niet opnieuw zolang
# hij loopt, de lock hieronder vangt een tweede start met de hand, en Convex
# bewaakt het ook over machines heen (409 busy).
set -eu

ENV_FILE="${FACES_ENV_FILE:-$HOME/.config/clubalmanac/faces.env}"
IMAGE="${FACES_IMAGE:-clubalmanac-faces:latest}"
RUNTIME="${FACES_RUNTIME:-container}"   # terugval: docker (Colima)
LOCK="${TMPDIR:-/private/tmp}/clubalmanac-faces.lock"

stamp() { date '+%Y-%m-%dT%H:%M:%S%z'; }

if [ ! -f "$ENV_FILE" ]; then
  echo "$(stamp) geen instellingen: $ENV_FILE ontbreekt" >&2
  exit 2
fi
case "$(stat -f '%Lp' "$ENV_FILE" 2>/dev/null || stat -c '%a' "$ENV_FILE")" in
  600|400) ;;
  *) echo "$(stamp) $ENV_FILE moet alleen voor de eigenaar leesbaar zijn (chmod 600)" >&2; exit 2 ;;
esac

if ! mkdir "$LOCK" 2>/dev/null; then
  # Een lock van een run die niet meer bestaat (bv. na een herstart) gaat weg.
  pid="$(cat "$LOCK/pid" 2>/dev/null || true)"
  if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
    echo "$(stamp) er loopt al een run (pid $pid)" >&2
    exit 0
  fi
  rm -rf "$LOCK"
  mkdir "$LOCK"
fi
echo $$ > "$LOCK/pid"
trap 'rm -rf "$LOCK"' EXIT INT TERM

echo "$(stamp) run begint"
if [ "$RUNTIME" = "container" ]; then
  container system start >/dev/null 2>&1 || true
fi
set +e
"$RUNTIME" run --rm --env-file "$ENV_FILE" "$IMAGE"
code=$?
set -e
echo "$(stamp) run klaar (exitcode $code)"
exit "$code"
