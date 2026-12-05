#!/bin/bash
# A real install of Dental Hub into a temporary folder on Linux, start to finish, with the same code the Windows and Linux installers use.
# Run as root:   sudo scripts/check-install.sh
# What it does, in order:
#   1. checks the systemd unit text with systemd-analyze (when that tool exists)
#   2. installs as root into <temp>/program (packages from npm and a real build), data in <temp>/data owned by a normal user
#   3. starts it as that normal user with the exact command the service uses, waits for the health address, logs in with a sample login
#   4. stops it the Linux way (the stop signal) and checks the database files were closed properly
#   5. cuts the power (kills everything at once), starts again and checks the database recovers and the data is still there
#   6. stops it the Windows way (no signal: the server is ended at once, then the database is asked to close) and checks the files again
#   7. updates to a "new version" (backup first), then tries a broken version and checks it goes back to the good one
#   8. uninstalls and checks the data folder is kept
# Settings: DH_CHECK_USER (default nixbld1), DH_CHECK_PORT (4370), DH_CHECK_PGPORT (54399),
#           DH_CHECK_PREBUILT=<built folder> to skip npm and the build (quick trial; the real check leaves it unset), DH_CHECK_KEEP=1 to keep the folder.
# It never touches the real service names or folders: everything is under one temporary folder and runs without a system service.
set -euo pipefail
SRC=$(cd "$(dirname "$0")/.." && pwd)
RUNAS=${DH_CHECK_USER:-nixbld1}; PORT=${DH_CHECK_PORT:-4370}; PGPORT=${DH_CHECK_PGPORT:-54399}
[ "$(id -u)" = 0 ] || { echo "Run as root (it installs as root and runs the app as $RUNAS)"; exit 5; }
id "$RUNAS" >/dev/null 2>&1 || { echo "The user $RUNAS does not exist. Set DH_CHECK_USER to a normal user."; exit 2; }
NODE=$(command -v node); WORK=$(mktemp -d /tmp/dh-check-XXXXXX); chmod 755 "$WORK"
PROGRAM=$WORK/program; DATA=$WORK/data; HOMEDIR=$WORK/home; mkdir -p "$HOMEDIR"; chown "$RUNAS" "$HOMEDIR"
I="$NODE $PROGRAM/current/scripts/install.mjs"; BASE=http://127.0.0.1:$PORT
declare -a TIMES; T0=$(date +%s%N)
lap() { local now tenths; now=$(date +%s%N); tenths=$(( (now - T0) / 100000000 )); TIMES+=("$(printf '%-74s %5d.%d s' "$1" $((tenths / 10)) $((tenths % 10)))"); T0=$now; }
say() { echo; echo "== $*"; }
fail() { echo "FAILED: $*"; echo "Folder kept for reading: $WORK"; exit 1; }
asuser() { su "$RUNAS" -s /bin/bash -c "export HOME=$HOMEDIR; $*"; }
state() { $NODE "$SRC/scripts/install.mjs" dbstate --data-dir "$DATA"; }
dbprocs() { pgrep -u "$RUNAS" -f -- "-D $DATA/pg" | wc -l; }
login() { curl -s -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -d '{"email":"it@smilepoint.test","password":"Demo@2026"}' "$BASE/api/auth/login"; }
patients() { local jar; jar=$(mktemp); curl -s -c "$jar" -o /dev/null -X POST -H 'content-type: application/json' -d '{"email":"it@smilepoint.test","password":"Demo@2026"}' "$BASE/api/auth/login"; curl -s -b "$jar" "$BASE/api/patients?pageSize=1" | $NODE -e 'let s="";process.stdin.on("data",c=>s+=c).on("end",()=>{try{console.log(JSON.parse(s).total)}catch{console.log("?")}})'; rm -f "$jar"; }
cleanup() { local code=$?; if [ -f "$DATA/run/wrapper.pid" ]; then asuser "$NODE $SRC/scripts/install.mjs stop --data-dir $DATA" >/dev/null 2>&1 || true; fi; pkill -9 -u "$RUNAS" -f -- "-D $DATA/pg" 2>/dev/null || true; if [ "${DH_CHECK_KEEP:-}" != 1 ] && [ $code = 0 ]; then rm -rf "$WORK"; fi; }
trap cleanup EXIT

say "1. systemd unit text"
UNIT_DIR=$WORK/unit; mkdir -p "$UNIT_DIR"
$NODE "$SRC/scripts/install.mjs" plan --platform linux --json --node "$NODE" | $NODE -e 'let s="";process.stdin.on("data",c=>s+=c).on("end",()=>process.stdout.write(JSON.parse(s).service.unit))' > "$UNIT_DIR/dental-hub.service"
if command -v systemd-analyze >/dev/null 2>&1; then
  # The unit names the service account and the installed paths, which do not exist on a machine where nothing is installed: those two complaints are expected, anything else is a fault.
  OUT=$(systemd-analyze verify "$UNIT_DIR/dental-hub.service" 2>&1 || true); echo "$OUT" | sed 's/^/   /'
  REAL=$(echo "$OUT" | grep -v -E "is not executable|No such file or directory|does not exist|Failed to prepare filename|^$" || true)
  [ -z "$REAL" ] && UNIT_RESULT="systemd-analyze verify: no complaint about the unit text itself" || UNIT_RESULT="systemd-analyze verify complained: $REAL"
else UNIT_RESULT="systemd-analyze is not on this machine: the unit text was not checked by systemd"; fi
echo "   $UNIT_RESULT"; [ "$(ps -p 1 -o comm=)" = systemd ] && INIT="systemd is the init system here" || INIT="systemd is NOT the init system here ($(ps -p 1 -o comm=)), so the unit could not be enabled or started by systemd"; echo "   $INIT"
lap "1. unit text checked"

say "2. install as root (program) with the data folder owned by $RUNAS"
PRE=(); [ -n "${DH_CHECK_PREBUILT:-}" ] && PRE=(--prebuilt "$DH_CHECK_PREBUILT")
$NODE "$SRC/scripts/install.mjs" install --source "$SRC" --program-dir "$PROGRAM" --data-dir "$DATA" --port "$PORT" --pg-port "$PGPORT" --service none --service-user "$RUNAS" --unattended --sample --lang en "${PRE[@]}"
chown -R "$RUNAS" "$DATA"; chmod 700 "$DATA"
[ "$(stat -c %a "$DATA/.session-secret")" = 600 ] || fail "the session secret is readable by others"
[ -z "$(find "$PROGRAM" -maxdepth 3 -name .session-secret -o -maxdepth 3 -name data -type d | head -1)" ] || fail "data or a secret was copied into the program folder"
lap "2. install (copy, packages, build, settings)${DH_CHECK_PREBUILT:+ [prebuilt, not the real build]}"

say "3. start as $RUNAS with the command the service uses, first start creates the database and loads the sample data"
asuser "cd $PROGRAM && $I start --data-dir $DATA" || fail "it did not start"
$I health --data-dir "$DATA" --wait 1500 >/dev/null || { tail -30 "$DATA/logs/service.log"; fail "no healthy answer after the first start"; }
lap "3. first start until healthy (database created, 16,000 sample patients loaded)"
[ "$(login)" = 201 ] || [ "$(login)" = 200 ] || fail "the sample login was refused: $(login)"
P1=$(patients); echo "   health: $(curl -s $BASE/api/health)"; echo "   sample login accepted, patients in the list: $P1"
[ "$(find "$PROGRAM" -user "$RUNAS" | wc -l)" = 0 ] || fail "the running app wrote into the program folder"
echo "   the running app wrote nothing into the program folder (it cannot: root owns it)"

say "4. stop the Linux way (stop signal)"
asuser "$I stop --data-dir $DATA"; S=$(state); echo "   database state on disk: $S, database processes left: $(dbprocs)"
[ "$S" = "shut down" ] && [ "$(dbprocs)" = 0 ] && [ ! -f "$DATA/pg/postmaster.pid" ] || fail "not a clean stop"
lap "4. clean stop (signal)"

say "5. power cut: everything killed at once, then started again"
asuser "cd $PROGRAM && $I start --data-dir $DATA"; $I health --data-dir "$DATA" --wait 300 >/dev/null || fail "no healthy answer after a normal restart"
lap "5a. normal start until healthy (database already there)"
WPID=$($NODE -e "console.log(JSON.parse(require('fs').readFileSync('$DATA/run/wrapper.pid','utf8')).pid)")
CPIDS=$(pgrep -P "$WPID" || true); kill -9 "$WPID" $CPIDS 2>/dev/null || true; pkill -9 -u "$RUNAS" -f -- "-D $DATA/pg" || true; sleep 1
S=$(state); echo "   after the kill, database state on disk: $S (anything but 'shut down' means it was not closed)"; [ "$S" != "shut down" ] || fail "the kill did not leave an unclean database, the test proves nothing"
asuser "cd $PROGRAM && $I start --data-dir $DATA"; $I health --data-dir "$DATA" --wait 300 >/dev/null || { tail -30 "$DATA/logs/service.log"; fail "it did not come back after the power cut"; }
P2=$(patients); echo "   it came back by itself. patients before: $P1, after: $P2"; [ "$P1" = "$P2" ] || fail "data changed across the power cut"
lap "5b. start after a power cut until healthy (database recovers by itself)"

say "6. stop the Windows way (no signal: server ended at once, then the database is asked to close)"
asuser "$I stop --data-dir $DATA" >/dev/null
asuser "cd $PROGRAM && DH_STOP_LIKE_WINDOWS=1 $I start --data-dir $DATA"; $I health --data-dir "$DATA" --wait 300 >/dev/null || fail "no healthy answer"
asuser "$I stop --data-dir $DATA"; S=$(state); echo "   database state on disk: $S, database processes left: $(dbprocs)"; grep -c "pg_ctl stop: exit 0" "$DATA/logs/service.log" | sed 's/^/   times the database was asked to close by pg_ctl so far: /'
[ "$S" = "shut down" ] && [ "$(dbprocs)" = 0 ] || fail "the Windows way of stopping did not close the database cleanly"
$NODE -e "const l=JSON.parse(require('fs').readFileSync('$DATA/run/last-stop.json','utf8')); if(!l.clean||!l.askedDatabase) process.exit(1)" || fail "the stop record does not say clean"
lap "6. clean stop (the Windows road, tried on Linux)"

say "7. update, then a broken version that must be rolled back"
asuser "cd $PROGRAM && $I start --data-dir $DATA"; $I health --data-dir "$DATA" --wait 300 >/dev/null || fail "no healthy answer"
R1=$(basename "$(readlink -f "$PROGRAM/current")"); sleep 1
UP=(); [ -n "${DH_CHECK_PREBUILT:-}" ] && UP=(--prebuilt "$DH_CHECK_PREBUILT")
# the update runs as root, as on a real server; it starts the app again as the service account, never as root
$NODE "$SRC/scripts/install.mjs" update --source "$SRC" --data-dir "$DATA" "${UP[@]}" > "$WORK/update.json" || { cat "$WORK/update.json"; fail "the update failed"; }
tail -1 "$WORK/update.json" | sed 's/^/   /'
R2=$(basename "$(readlink -f "$PROGRAM/current")"); [ "$R1" != "$R2" ] || fail "the update did not switch the release"
ls "$DATA/backups" | head -3 | sed 's/^/   backup made before the update: /'; [ -n "$(ls "$DATA/backups")" ] || fail "no backup was made before the update"
[ "$(patients)" = "$P1" ] || fail "data changed across the update"
lap "7a. update (backup, build, stop, switch, start, health)${DH_CHECK_PREBUILT:+ [prebuilt]}"
# a broken version: built files that end at once. It reuses the packages of the running release, so this step never needs the network.
BROKEN=$WORK/broken-built; mkdir -p "$BROKEN/server" "$BROKEN/web"; ln -s "$(readlink -f "$PROGRAM/current")/node_modules" "$BROKEN/node_modules"
cp -r "$(readlink -f "$PROGRAM/current")/server/dist" "$BROKEN/server/dist"; cp -r "$(readlink -f "$PROGRAM/current")/web/dist" "$BROKEN/web/dist"
echo "console.error('this version is broken on purpose'); process.exit(1);" > "$BROKEN/server/dist/main.js"; sleep 1
set +e; $NODE "$SRC/scripts/install.mjs" update --source "$SRC" --data-dir "$DATA" --prebuilt "$BROKEN" --wait 25 > "$WORK/update-broken.json"; RC=$?; set -e
tail -1 "$WORK/update-broken.json" | sed 's/^/   /'
[ $RC != 0 ] || fail "a broken version was accepted"
R3=$(basename "$(readlink -f "$PROGRAM/current")"); [ "$R3" = "$R2" ] || fail "after the broken version the release is $R3, expected $R2"
$I health --data-dir "$DATA" --wait 120 >/dev/null || fail "the good version does not answer after going back"
[ "$(patients)" = "$P1" ] || fail "data changed across the rollback"; echo "   back on release $R3, it answers, patients: $(patients)"
lap "7b. broken update detected and rolled back"

say "8. uninstall keeps the data"
$NODE "$SRC/scripts/install.mjs" stop --data-dir "$DATA" >/dev/null
cp "$SRC/scripts/install.mjs" "$WORK/uninstall.mjs"; (cd "$WORK" && $NODE "$WORK/uninstall.mjs" uninstall --data-dir "$DATA" --unattended)
[ ! -e "$PROGRAM" ] || fail "the program folder is still there"
[ -f "$DATA/config.json" ] && [ -f "$DATA/.session-secret" ] && [ -f "$DATA/pg/PG_VERSION" ] && [ -n "$(ls "$DATA/backups")" ] || fail "the data folder was damaged by the uninstall"
[ "$(state)" = "shut down" ] || fail "the database was not closed before the uninstall"
echo "   program folder removed, data folder kept ($(du -sh "$DATA" | cut -f1)), database state: $(state)"
lap "8. uninstall"

say "ALL STEPS PASSED"
echo "   $UNIT_RESULT"; echo "   $INIT"; echo "   Node $($NODE -v), $(nproc) processor cores, run as root with the app as $RUNAS"
printf '   %s\n' "${TIMES[@]}"
