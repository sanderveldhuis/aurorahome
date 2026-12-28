#!/bin/bash
# Runs at the end of the GlideLite install script, from the unpacked release directory, as root.
# Creates the MariaDB database and user for the recorder. The generated password is stored in
# /etc/<project>/secrets.json, outside /opt/<project> which is wiped on every install.
set -euo pipefail

NAME=$(ls opt | head -n 1)
CONFIG="/opt/$NAME/glconfig.json"
SECRETS="/etc/$NAME/secrets.json"
DATABASE=$(node -p "require('$CONFIG').recorder.database")
DBUSER=$(node -p "require('$CONFIG').recorder.user")

read -p "MariaDB password: " MARIADB_PASSWORD
read -p "UniFi API key: " UNIFI_API_KEY

mkdir -p "/etc/$NAME"
chmod 700 "/etc/$NAME"
[ -f "$SECRETS" ] || echo '{
  "mariadb": {
    "password": "'"$MARIADB_PASSWORD"'"
  },
  "unifi": {
    "apiKey": "'"$UNIFI_API_KEY"'"
  }
}' > "$SECRETS"
chmod 600 "$SECRETS"

if [ -z "$MARIADB_PASSWORD" ]; then
  MARIADB_PASSWORD=$(head -c 32 /dev/urandom | base64 | tr -dc 'A-Za-z0-9')
  node -e "
    const fs = require('fs');
    const secrets = JSON.parse(fs.readFileSync('$SECRETS'));
    secrets.mariadb = { ...secrets.mariadb, password: '$MARIADB_PASSWORD' };
    fs.writeFileSync('$SECRETS', JSON.stringify(secrets, null, 2));
  "
fi

systemctl enable --now mariadb

# Root authenticates through the unix socket on Debian and Raspberry Pi OS
mariadb <<SQL
CREATE DATABASE IF NOT EXISTS \`$DATABASE\` CHARACTER SET utf8mb4;
CREATE USER IF NOT EXISTS '$DBUSER'@'localhost' IDENTIFIED BY '$MARIADB_PASSWORD';
ALTER USER '$DBUSER'@'localhost' IDENTIFIED BY '$MARIADB_PASSWORD';
GRANT ALL PRIVILEGES ON \`$DATABASE\`.* TO '$DBUSER'@'localhost';
SQL

echo "MariaDB database '$DATABASE' is ready for user '$DBUSER'"
