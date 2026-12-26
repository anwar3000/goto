# Android app

## Set up the permanent key (once)

Android installs an update over an app only if both are signed with the same key. Without one, each build is a trial: installing the next means uninstalling first, **which deletes anything not yet uploaded**.

Create the key on any computer with Java:

```sh
keytool -genkeypair -storetype PKCS12 -keystore goto-release.p12 -alias goto -keyalg RSA -keysize 4096 -validity 20000 -dname "CN=GoTo"
```

In GitHub: Settings → Secrets and variables → Actions → New repository secret.

| Name | Value |
|---|---|
| `KEYSTORE_BASE64` | the output of `base64 -w0 goto-release.p12` (on a Mac: `base64 -i goto-release.p12`) |
| `KEYSTORE_PASSWORD` | its password |

Keep the file and password somewhere safe and never commit them: this repository is public. If they are lost, no update can ever be installed over the app again.

## Get the APK

Until the permanent key is set up, download the trial `goto-trial.apk` from the repository's [Releases](https://github.com/anwar3000/goto/releases) page. No sign-in needed.

Every push also builds one, for signed-in users on a computer: Actions → the latest run → Artifacts → `goto-android` (a ZIP with the APK inside).

For a release that the app can find with Settings → Check for an update, raise `version` in `package.json`, commit and push to main. The build publishes the signed release by itself. A tag works too:

```sh
git tag v0.1.1 && git push --tags
```

## On the phone

1. Install, open, allow **precise** location.
2. Settings → sign in.
3. History → Record my journeys. Allow the notification.
4. Settings → Open battery settings → GoTo → do not optimize. Samsung otherwise puts it to sleep.
5. Settings → Allow all the time, so recording resumes by itself after a restart.

While recording, the notification has an **Add place** button that works from the lock screen. Share a place from Google Maps to GoTo to save it.

## Google Play, later

The build already makes a signed `.aab`. Google will ask for a privacy policy, a declaration and short video for background location (what it is for: resuming a journey recording after a restart), and the foreground service declaration for type `location`.
