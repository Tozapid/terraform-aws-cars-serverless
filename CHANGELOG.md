# Changelog

## v0.14.0

### Added

- A new service, expense or income is filled in with the amount of the last event of its category, as a refuel is with the last price of its station, until the amount is changed by hand; under the field stands that amount with its date, a press puts it back.

### Changed

- A press on a reminder under "Due" on the overview opens the form of a new event of its category, of the kind of the last one (an expense when there was none), instead of the settings of the reminder. Those open from the Reminders tab, as before, and for a reader of the car.

## v0.13.0

### Added

- The cloud in the kWh field of a charge offers the earlier charges: when the history of the Home Assistant entity (the last 10 days) holds more than one, the last goes in as before and a small list under the field shows up to five by time and kWh, and the last two added up, for a car moved from one socket to another. `GET /api/cars/<car>/charge` gives them as `sessions`. MQTT has no history and works as before.

## v0.12.0

### Added

- The energy of a charge from the car's external service: its settings take a second, optional sensor, the charged energy (an entity of Home Assistant in Wh, kWh or MWh, or an MQTT topic in kWh), and the kWh field of a charge gets a cloud that fills it in (`GET /api/cars/<car>/charge`); the total or the price follows. Without the sensor there is no cloud.

### Changed

- The cloud in the odometer field turns into a spinner while the service is asked, without a text, the bar or the note of the loading indicator (a request with `quiet: true` is left out of `web/loading.js`). A failure shows in a pop-up message instead of under the field, and the cloud goes away when the service turns out to be disconnected.

### Fixed

- Pop-up messages were covered by an open dialog: they now show inside it.

## v0.11.0

### Changed

- The public demo is static files on S3 and CloudFront (`demo/`): the page of `web/`, with the answers of the API made in the visitor's browser (`demo/web/`). It no longer deploys the module.

### Removed

- The reset of the demo: the function `<name>-reset`, its schedule, roles, log group and SSM parameter, and the input `reset_delay_hours`. A site that sets `reset_delay_hours` takes the line out; one that does not has nothing to do.

## v0.10.0

### Changed

- Every backup is full: one archive, `backups/<name>-<version>-<date>.tar.gz`, that holds the table, the users, the parameters and every file of the users (with its content type and metadata) and `manifest.json`, whatever the other backups hold. Before, a backup listed the files and stored only those no earlier backup had (`blobs/`), so its size showed only what was new and it looked worthless once the first was deleted. The archive goes up in parts (S3 multipart upload), over several invocations of the function for a big site; its state is in `state/<id>.json`. The column of the size in Settings → Backups is now the size of the archive.
- `scripts/restore_backup.py` reads the archive, from the bucket (`--backup`) or a downloaded copy (`--archive`).
- The function gets `SITE_NAME` for the name of the archive, and `s3:AbortMultipartUpload` on the backup bucket in place of the tagging permissions it no longer needs.
- The first backup after the upgrade deletes the incremental backups of the earlier versions; nothing to do by hand. The bucket then holds one archive for each backup kept, the files included.
- Settings → Backups lists the backups in two lines each, when and how, then what it holds and its size, with the buttons on the right (under it on a narrow screen), in place of a table too wide for the dialog.
- Backups are kept grandfather-father-son: after each backup stays the newest of each of the last 3 days, 3 weeks and 3 months that have one (and, with backups every few hours, of the last 3 hours), the rest is deleted; only periods no shorter than the backups count (every week: weeks and months; every month: months). Settings → Backups sets the numbers, 0 to 100 each, and offers only those periods, and shows in the list what each backup is kept as. The settings Keep, days and Keep at least are gone (`retention_days` and `keep_min` in `settings.json` are ignored). A failed backup goes once a newer one is done, or after 7 days.

### Added

- Settings → Backups downloads a backup: a link to its archive in S3, valid for an hour.

## v0.9.0

### Added

- A loading indicator (`web/loading.js`, `web/loading.css`, the same in every `*-serverless` module). A site nobody has opened for a while answers slowly, a cold start of the Lambda functions and Cognito, and the page looked stuck for those seconds: now a spinner holds the page until it starts, a bar runs along the top while a request to the API or to Cognito takes longer than 0.3 s, and after 2.5 s a note says the server is waking up (in the language of the page). A quick request shows nothing; with reduced motion the bar pulses instead of running.
- The offline copy of the page (`web/sw.js`) holds the two new files; its cache is `cars-shell-v6`.

## v0.8.0

### Added

- `site_backup`: backups of the whole site to a bucket of the module, `<name>-backups-<account>` (`site-backup.tf`, `lambda/site_backup.py`): the table, the Cognito users and groups, the files and the SSM parameters under `/<name>/`. Administrators set how often, when and how long to keep them in Settings → Backups, take one at once and delete one; each backup names the version of the module that made it; `scripts/restore_backup.py` puts a backup back (README, Backups). Off by default; the demo shows the section turned off.

## v0.7.0

### Changed

- The daily job runs on a schedule of EventBridge Scheduler (`schedules.tf`: the group `<name>`, the role `<name>-scheduler`) instead of a scheduled EventBridge rule, which AWS now calls legacy. The next apply deletes the rule `<name>-daily` and makes a schedule of the same name. A deploy role needs `scheduler:*Schedule*` on `schedule/<name>*` and `schedule-group/<name>*` (see README).

### Added

- `reminder_schedule_timezone`: the time zone of `reminder_schedule`, such as `Europe/Berlin`, so that the mails keep their hour across daylight saving time. `UTC` by default, as before.

## v0.6.4

### Security

- The signed cookies of CloudFront are signed with SHA-256 instead of SHA-1 (RSASSA-PKCS1-v1_5, the same key), with the cookie `CloudFront-Hash-Algorithm=SHA256`.
- The certificate of `domain_name` is ECDSA P-256 (`EC_prime256v1`) instead of RSA 2048: the next apply makes a new one and moves CloudFront to it.
- The security policy of a custom domain is `TLSv1.2_2025` instead of `TLSv1.2_2021`: it drops the SHA-224 signature schemes and the CHACHA20 ciphers, and keeps TLS 1.3 with its post-quantum key exchange.

## v0.6.3

### Changed

- The module is in the Terraform Registry as `Tozapid/cars-serverless/aws`, and the repository is renamed to `terraform-aws-cars-serverless`, the name the Registry takes. A site takes the module as `source = "Tozapid/cars-serverless/aws"` with `version = "X.Y.Z"` instead of `git::…?ref=vX.Y.Z`; the old address of the repository still redirects, so a site on a git source keeps working.
- `releases_repository` defaults to `Tozapid/terraform-aws-cars-serverless`, and the link to the source on the page goes there.

## v0.6.2

### Fixed

- The release of a version is the tag `v0.6.2`, as the entry of this changelog writes it; the latest releases before it went out as tags without the `v`, such as `0.6.1`, and stay so. Settings → Version lists the releases of both kinds.

## v0.6.1

### Fixed

- The odometer from a service: a failure shows under the odometer field of the event, and stays there until the next try, instead of a toast that went by.

## v0.6.0

### Added

- The odometer of a new event from an external service: a car's settings name the service — an entity of Home Assistant (a long-lived access token, the unit of the entity or one chosen) or a topic of an MQTT broker with a retained message (a number, or JSON with the number under a key) — and a small cloud inside the odometer field fills it in. One press is one reading, nothing is polled. The token or password stays in the table and never goes back to the page; an API key, a share link and a user with read access reach neither the odometer nor the source, and a source has to be at a public address.
- Inviting a user gives them access to the administrator's cars at once (`POST /api/admin/users` with `cars: [{car, role}]`, checked before the account is made), and an administrator may keep a user from adding cars of their own (`own_cars`, on the invitation and on the list): such a user sees only the cars shared with them. Users of before keep adding cars.
- A third level of access to a car, owner: a writer who also changes the car's settings and the source of its odometer, and finds "Edit" on the car. The photo, imports, deletion and who may open the car stay with its owner.

### Changed

- Settings: the password and two-factor authentication share one tab, "Password and 2FA".
- Settings → Access is one list of people: an account, and its access to the user's cars as chips ("Model 3 · owner"), added from one field that offers every car with every level and taken away with ×; an administrator sees everyone there with their account (status, two-factor authentication, administrator, a new password, disable, delete), on the tab "Access and users". The levels are named reader and writer.

## v0.5.0

### Changed

- The functions run on Python 3.15 with lazy imports (PEP 810, `PYTHON_LAZY_IMPORTS=all`): a module loads when it is first used, so a cold start skips what the request does not need.

## v0.4.0

### Changed

- The demo is reset six hours after the first change instead of every hour, and not at all while nobody changes anything: most hours of a demo cost nothing now. The first change through the API (any request but a read that succeeds) makes a one-off schedule `<name>-reset` of EventBridge Scheduler, which calls the reset function `reset_delay_hours` later with the role `<name>-reset-scheduler` and then deletes itself; while it waits, further changes make none. The EventBridge rule of the hourly reset is gone. `reset_schedule` became `reset_delay_hours`, a number of hours (`0`, the default, no reset; `6` in the demo).
- The sign-in page of the demo says when it goes back to the start: six hours after a change.

## v0.3.4

### Removed

- `demo/moved.tf`: the state of the demo already keeps its resources under `module.cars`. A site that still has the resources at the top of its state moves them in its own root module before taking this version.

## v0.3.3

### Added

- Access to a car for another user: Settings → Access — the user's email, the car and "View" or "View and change". They find the car on the Cars tab ("Cars shared with me") and in "Whose cars"; with change they add and edit its events, reminders and drafts, while its settings, imports and deletion stay with the owner. Deleting a car or a user drops their grants.

### Changed

- The repository is a Terraform module: the root makes no providers and no backend (the caller passes `aws` and `aws.global`), and a site is a module call pinned to a release tag, `git::https://github.com/Tozapid/cars-serverless-aws.git?ref=vX.Y.Z`; a newer version of a site is a newer `ref`. The public demo is a call of the module in `demo/`, which the CI deploys (`working_directory: demo`); `demo/moved.tf` moves its resources under `module.cars` in the state. The defaults are those of a production site (`demo = false`, no reset); `name` and `admin_email` have none. New inputs: `ses_identity` (false when the caller manages the SES identity of the domain) and `totp_issuer` (the name in an authenticator app, "Cars demo" in the demo). The region comes from the provider, the tags from its `default_tags`; the zips of the functions are built in `.build/` of the root module. `examples/production.tfvars` became `examples/production/main.tf`.
- The drafts of an event form are kept with the car in the table rather than in the browser: they open in any browser and for everyone with write access to the car (with a note of whose draft it is). Offline a draft waits in the browser and goes later; saving the event deletes it in the table too, also from the offline queue. Old drafts of the browser move to the table when the car opens.
- On an iPhone the page no longer zooms in on a tap into a field: fields on touch screens are 16px (Safari zooms into smaller text), the text size does not change on rotation, and the Export menu and the owner picker stay inside the screen.

### Fixed

- A new form wrote a draft without a single edit — from the place found by geolocation and the category filled in — and after "Discard the draft" it came back. A draft is now written only after an edit by hand.

## v0.3.2

### Added

- An "Add to Home Screen" button on a short form, outside the installed app. A page cannot put itself on the home screen of an iPhone, so on an iPhone the button shows the two steps in Safari; where the browser offers an install prompt (Chrome on Android), the button opens it.

### Changed

- The icon takes the colours of the other projects: a white car on indigo (`#4f46e5`), drawn like their icons, in place of the teal one; `theme-color` and the manifests follow. A phone gets PNGs it can show sharply: `apple-touch-icon.png` (180 × 180, square, iOS rounds it) for the home screen of an iPhone, which takes no SVG, and `icon-192.png` and `icon-512.png` in the manifests for Android.

### Fixed

- A short form added to the home screen of an iPhone still opened the start page after v0.3.1: Safari read the manifest of the page before the page swapped it, and the form was in the `#fragment` of the address. A short form now has an address of its own, `/add/<kind>/<car>/`: the CloudFront function `cloudfront/manifest.js` serves the page there and `/add/<kind>/<car>/manifest.json` beside it, with the form as its `start_url`, and the page links its manifest relatively, so Safari finds the form's at once. Links of the form `/#add/<kind>/<car>` go to the new address. An icon added before this opens the start page; add it again from the form.

## v0.3.1

### Changed

- The car card no longer has the "Links for the phone" block (the links of the short forms with Copy and QR code). The link of a short form stays in the title of the form of a new event.

### Fixed

- A short form (`/#add/<kind>/<car>`) added to the home screen of an iPhone opened the start page: the page linked one manifest for every address, with `start_url` `/`, and Safari takes the address to open from it. A short form now links a manifest of its own, `/manifest/add/<kind>/<car>.json`, made by the CloudFront function `cloudfront/manifest.js` on the default behaviour, whose `start_url` is the form and whose name is the kind and the car. A home screen icon added before this still opens the start page; add it again.
- A preview could not be deployed once the account held ten CloudFront public keys (`TooManyPublicKeys`), a limit that is not raised. A preview (`<name>-pr<N>`) now signs file cookies with the key of the main site, which publishes its ids in the SSM parameter `/<name>/cloudfront-key-ids`; only the main site makes a key. `files_key_from` names another stack to borrow from, or `""` for a key of its own. The main site has to be deployed with this version before the first such preview.
- The API log wrote the path of every request to CloudWatch, the token of a share link (`/api/share/<token>/…`) included. It now names the route (`GET /api/share/*/cars/*/events -> 200`): each word comes from a fixed list, anything else is `*`. CodeQL reported the path as clear-text logging of sensitive data (`py/clear-text-logging-sensitive-data`).

## v0.3.0

### Added

- CloudFront access logs, optional: with `access_logs_bucket` set, the standard logs (v2) of the distribution go to that bucket under `cloudfront/<name>/` as JSON lines, and the S3 server access logs of the files bucket under `s3/`, for an overview of the account such as [account-serverless-aws](https://github.com/Tozapid/account-serverless-aws) to read. The CI passes the repository variable `ACCESS_LOGS_BUCKET`; unset, there are none.

## v0.2.0

### Added

- Work without a network: the page installs on a phone as an app (PWA) and opens with the data last loaded; new events, with their receipts and photos, wait in a queue of the browser and go by themselves when the network is back, and sending one again does not make it twice.

### Changed

- Import and export on the Cars page are two menu buttons next to "Add a car": Import (Car Expenses backup, JSON file) and Export (JSON file, events to CSV), with the car chosen in the window. The buttons on the cards of the cars and "Export CSV" in the list of events are gone.

### Fixed

- The map no longer slides over the top menu when the page scrolls: the layers of Leaflet stay inside a stacking context of their own.
- Dialogs on a phone: the title with × and the buttons hid under the bars of the browser. A dialog is now as high as the visible screen (`100dvh`), with the title and the buttons held in place while the form scrolls between them.

## v0.1.0

### Added

- Cars of their own per user: name, make, model, year, VIN, number plate, energy in kWh or litres, currency, notes, sold, and a photo opened full size on a click; the list of cars tells the day of the last event and how many there are.
- Events of a car: charges and refuels, service, expenses and income, with date and time, odometer, a category with its own list of choices (opening on a click even when filled in), notes, receipts, photos and PDFs — photos shrunk by the browser and also pasted from the clipboard (⌘V / Ctrl+V) — and "leave out of the statistics". Of quantity, unit price and total a change of one counts the one of the other two that was filled in earliest, and a new refuel takes the last price of its station.
- Fuels of a refuel: petrol, diesel, gas (LPG), methane (CNG, in kilograms) and electricity, guessed from the station when not given. A car on more than one fuel, such as gas and petrol, gets the consumption per 100 km, the quantity, the price of a litre and the price of a kilometre of each, and a chart of them.
- Statistics counted by the page for 12 months, a year or all the time: distance and kilometres a day, costs and costs less income, the price of a kilometre, a day and a month, consumption per 100 km, the average price of a kWh or a litre, shares of stations and categories, totals by year; an (i) on every tile tells what it is and its formula. An event left out of the statistics counts for the odometer only, within the counted events.
- Charts of costs, kilometres, the odometer, consumption and the price of a kilometre by day, week, month or year, with a crosshair shared across them, zoom by selecting a stretch, a large view, and series hidden or shown alone from the legend.
- The place of an event from the location of the browser or a click on a map; the categories used near it come first, and the nearest becomes the category of a new event. A map of the events with an icon of their kind, near ones grouped and opened with a click, and a table of the places; a place also opens in a panel with a map from the list of events.
- Reminders after so many days, weeks, months or years and kilometres from the last event of their category, on a day of every month or on chosen days of the week, with a start date; "soon" and "overdue" on the page, and once a day by mail in the language of the page.
- Short forms of each kind of event under links of their own, with a QR code, to open on a phone; a draft of every form kept in the browser until it is saved, deleted or cancelled.
- Import of a backup of the Android app Car Expenses: refuels, expenses by pattern, income, odometer readings, reminders from the patterns with a period, the fields of the car, its photo, purchase and sale, and the photos of the expenses; into a car, or a new car for each vehicle of the file; leva converted to euro if asked.
- Export of a car to a JSON file with its events, reminders and, if asked, its receipts and photos, and the import of such a file as a new car or into one, also into another account; the list of events as CSV.
- API keys for programs, read or read and write, and share links that open the cars or one car read only without a sign-in, for a time or for good; each tells where and when it was made and last used, and how often.
- Administrators (Cognito group `admins`) invite and manage the users in Settings → Users, and look at the cars of every user, read only.
- Settings: password, two-factor authentication with an authenticator app, language (English, Russian, French, Italian), mails of the reminders, API keys, share links, users for administrators, version.
- The public demo: the sign-in published and filled in, no mail, the administration read-only, and an hourly reset to the examples of `seed/seed.json`.
