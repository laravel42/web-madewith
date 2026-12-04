#!/usr/bin/env bash
# One-time setup so the VPN rotation can run unattended (nightly cron job)
# without asking for the sudo password.
#
#   sudo workers/videos/install-vpn-sudoers.sh [config-dir]   # default ~/vpn-wg
#
# 1. Copies each WireGuard config into /etc/wireguard/<name>.conf, owned by
#    root and readable only by root. wg-quick runs a config's PostUp/PreUp
#    lines as root, so the configs must not stay writable by your user.
# 2. Writes /etc/sudoers.d/madewith-vpn allowing, without a password, exactly:
#      wg-quick up <name>   wg-quick down <name>   wg show <name> latest-handshakes
#    for those names, and nothing else.
#
# Re-run it after adding or regenerating configs. To undo:
#   sudo rm /etc/sudoers.d/madewith-vpn /etc/wireguard/<name>.conf ...
set -euo pipefail

if [[ $EUID -ne 0 ]]; then
  echo "Run with sudo: sudo $0 ${1:-}" >&2
  exit 1
fi
user="${SUDO_USER:-}"
if [[ -z "$user" || "$user" == root ]]; then
  echo "Run it with sudo from your normal account (SUDO_USER is not set)." >&2
  exit 1
fi
home="$(getent passwd "$user" | cut -d: -f6)"
src="${1:-$home/vpn-wg}"
wg_quick="$(command -v wg-quick)" || { echo "wg-quick not found (dnf install wireguard-tools)" >&2; exit 1; }
wg="$(command -v wg)" || { echo "wg not found (dnf install wireguard-tools)" >&2; exit 1; }

shopt -s nullglob
confs=("$src"/*.conf)
if (( ${#confs[@]} == 0 )); then
  echo "No .conf files in $src" >&2
  exit 1
fi

install -d -m 700 -o root -g root /etc/wireguard
names=()
for conf in "${confs[@]}"; do
  name="$(basename "$conf" .conf)"
  # Interface names: letters, digits, - and _, at most 15 characters.
  if [[ ! "$name" =~ ^[A-Za-z0-9_-]{1,15}$ ]]; then
    echo "Skipping $conf: '$name' is not a valid interface name" >&2
    continue
  fi
  install -m 600 -o root -g root "$conf" "/etc/wireguard/$name.conf"
  names+=("$name")
done

cmds=()
for name in "${names[@]}"; do
  cmds+=("$wg_quick up $name" "$wg_quick down $name" "$wg show $name latest-handshakes")
done

tmp="$(mktemp)"
trap 'rm -f "$tmp"' EXIT
{
  echo "# MadeWith VPN rotation: written by workers/videos/install-vpn-sudoers.sh"
  printf 'Cmnd_Alias MADEWITH_VPN = %s' "${cmds[0]}"
  for cmd in "${cmds[@]:1}"; do printf ', \\\n    %s' "$cmd"; done
  echo
  echo "$user ALL=(root) NOPASSWD: MADEWITH_VPN"
} > "$tmp"

visudo -cf "$tmp" >/dev/null
install -m 440 -o root -g root "$tmp" /etc/sudoers.d/madewith-vpn

echo "Installed ${#names[@]} configs into /etc/wireguard and /etc/sudoers.d/madewith-vpn for $user."
echo "Check: sudo -n -l $wg_quick up ${names[0]}   (prints the command, no password prompt)"
