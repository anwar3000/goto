# Install on your Ubuntu server

You need Docker with the Compose plugin, and port 4055 free.

```sh
git clone https://github.com/anwar3000/goto.git
cd goto
./deploy/install.sh
```

It asks for a username, a password and a backup folder, creates random database credentials, builds, starts, and checks that the server answers. People can make their own account in the app; you approve them under Settings → People, where you can also let everyone in or nobody.

## Connect goto.thepetals.cc

GoTo listens on port 4055 without HTTPS. Cloudflare Tunnel adds HTTPS.

**Tunnel managed in the Cloudflare dashboard:** Zero Trust → Networks → Tunnels → your tunnel → Public hostnames → Add. Subdomain `goto`, domain `thepetals.cc`, type `HTTP`, URL `localhost:4055`. The DNS record is made for you.

**Tunnel configured by file:** add this above the last `service: http_status:404` rule, then restart cloudflared.

```yaml
  - hostname: goto.thepetals.cc
    service: http://localhost:4055
```
```sh
cloudflared tunnel route dns YOUR-TUNNEL goto.thepetals.cc
sudo systemctl restart cloudflared
```

If cloudflared itself runs in Docker, use the machine's address, such as `http://192.168.10.251:4055`, instead of `localhost`.

Do not put Cloudflare Access in front of this hostname: the Android app could not get past its login page.

**Check it**, from a phone on mobile data: <https://goto.thepetals.cc/api/health> should show `{"ok":true,…}`.

To close port 4055 to the home network as well, set `BIND=127.0.0.1` in `.env` and run `docker compose up -d`.

## Look after it

| | |
|---|---|
| Update | `git pull && ./deploy/install.sh` |
| Logs | `docker compose logs -f app` |
| Back up now | `docker compose exec backup bash /backup.sh once` |
| Did the backups work? | `tail backups/backup.log`. A file named `LAST_BACKUP_FAILED` means the last one did not |
| Restore | `./deploy/restore.sh backups/daily/goto-2026-12-26.dump` |
| List accounts | `docker compose exec app node apps/server/dist/cli.js users` |
| Add an account | `docker compose exec app node apps/server/dist/cli.js user-add NAME` |
| Approve someone from the command line | `docker compose exec app node apps/server/dist/cli.js approve NAME` |
| Make someone an owner, who manages people | `docker compose exec app node apps/server/dist/cli.js owner NAME` |
| Reset a password | `docker compose exec app node apps/server/dist/cli.js password NAME` |

## Backups

Every night at 02:00 the database is dumped, **restored into a scratch database and its rows counted**. Only then does it count as a backup. 14 daily, 8 weekly and 24 monthly copies are kept. Photos and voice notes are copied to `backups/media`; ones you delete in the app stay in the backup.

These protect against mistakes and a broken database, not against losing the machine. Put `BACKUP_DIR` on a different disk, and copy that folder somewhere else now and then.

After a restore the phone uploads whatever is newer by itself: it notices that the server went back in time.

`docker compose down` keeps your data. **`docker compose down -v` deletes the database and all photos.**
