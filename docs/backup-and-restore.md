# Back up and restore

Use a local installation archive when you need to move or recover Lodge. It
contains the hiring records, original candidate files, business and careers
settings, memberships, native operator identities, and Workable import history.
A vacancy's **Export this vacancy’s whole history (JSON)** gives the current
user's permitted view of one vacancy and document metadata. Use the installation
archive when you need the document bytes and the rest of the installation.
Lodge stores originals in database rows. The restore summary can report
`0 files` because it counts separate storage objects there. Check an original
download after restore.

## Back up

Stop dev or preview before exporting. If you started a foreground server, end
it with Ctrl-C and confirm it has stopped. From the source checkout:

```sh
git rev-parse HEAD
rer export --output exports/lodge.rer
```

Keep the archive and the recorded source revision in private storage. The
archive includes restricted candidate information. Keep private setup answers
separately for the same owner, application name and colour, and any deployment
configuration you need. Git source and setup files travel separately from the
data. Existing sessions, installation credentials, pending sign-in links and local
runtime state are excluded. Restored background sends and certain other pending actions require
fresh review. Import batches can be read after restore. Undo any batch you
still need to undo before exporting.

## Restore into a fresh checkout

From the source checkout, make a separate local clone. Replace
`<source-revision>` with the recorded commit. A remote clone at that same
commit also works if it contains all of your adaptation's source.

```sh
git clone --no-hardlinks . ../lodge-restored
install -d -m 700 ../lodge-restored/exports
install -m 600 exports/lodge.rer ../lodge-restored/exports/lodge.rer
cd ../lodge-restored
git switch --detach <source-revision>
rer install
rer import --input exports/lodge.rer --yes
rer setup --owner-email you@example.com
rer dev
```

Use the original owner's address in setup. To restore installation branding,
put the saved answers in a mode-0600 file inside the destination checkout,
such as `.rer/local/setup-answers.json`, and use
`rer setup --answers .rer/local/setup-answers.json --non-interactive` in place
of the owner-email command. Import comes before setup, which would claim the
owner and make the destination non-empty. Stage the archive in the destination
and pass a checkout-relative input path with no `..` segments.

A damaged or partial file is refused before the restored records are published.
If the CLI reports only that restore failed, check its `Full output` log path
for the underlying error inside that checkout. Keep the log private.
Leave the original installation intact while you verify the restored copy:

- Open `/jobs` and check the careers branding. In the owner workspace compare
  representative jobs, applications, custom values, workflow settings and
  hiring decisions with the source.
- Download an original candidate file and compare its bytes with the source.
- Sign in again as the owner and as a [narrower teammate](people-and-roles.md).
  Check both access to assigned work and refusal of restricted records.
- Review pending work and reconnect any needed providers before resuming use.

If you need to leave Lodge altogether, keep the installation archive and its
matching source. Use the restored copy to make readable vacancy history exports,
download original documents, and fulfill individual candidate access requests.
