# ProvenOwl iPhone build

Build-only wrapper. `dist/` is the same compiled web app that provenowl.web.app already serves to every browser.
The GitHub Action packages it into the iPhone app and uploads it to TestFlight. Signing files live only in encrypted
repository secrets. Source code of ProvenOwl is not in this repository.
