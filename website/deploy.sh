#!/bin/sh
# Build the showcase page and copy it to the public Droplet (ssh host sill-public).
# Caddy serves the static files at https://$DOMAIN/ with automatic HTTPS. Porkbun DNS
# points the domain at the Droplet (sill-domain point $DOMAIN).
set -e
DOMAIN=scrawlies.dev
cd "$(dirname "$0")/.."
npm run website
sed "s/@DOMAIN@/$DOMAIN/g" website/site.caddy > website/dist.caddy
ssh sill-public 'sudo install -d -o deploy -g deploy -m 755 /srv/scrawl-site /srv/scrawl-site/web'
rsync -a --delete --chmod=D755,F644 website/dist/ sill-public:/srv/scrawl-site/web/
rsync -a --chmod=F644 website/dist.caddy sill-public:/srv/scrawl-site/scrawl-site.caddy
rm website/dist.caddy
# Install the site file, and take it back out if Caddy rejects the result.
ssh sill-public 'sudo install -m 644 /srv/scrawl-site/scrawl-site.caddy /etc/caddy/sites/scrawl-site.caddy
if ! sudo caddy validate --config /etc/caddy/Caddyfile >/dev/null 2>&1; then
	sudo rm /etc/caddy/sites/scrawl-site.caddy
	echo "caddy validate failed; site file removed" >&2
	exit 1
fi
sudo systemctl reload caddy'
echo "deployed https://$DOMAIN/"
