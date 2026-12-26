# Changelog

## [0.3.2](https://github.com/chenhunghan/bank-mcp-app/compare/bank-mcp-app-v0.3.1...bank-mcp-app-v0.3.2) (2026-12-26)


### Bug Fixes

* **muse:** leave the list of tools to the server ([#12](https://github.com/chenhunghan/bank-mcp-app/issues/12)) ([f113eeb](https://github.com/chenhunghan/bank-mcp-app/commit/f113eebdfd039e7b59f72dcede6f99ff5742757b))

## [0.3.1](https://github.com/chenhunghan/bank-mcp-app/compare/bank-mcp-app-v0.3.0...bank-mcp-app-v0.3.1) (2026-12-25)


### Bug Fixes

* a refusal counts as soon as it begins, also when the rest is lost ([#10](https://github.com/chenhunghan/bank-mcp-app/issues/10)) ([8cb19d9](https://github.com/chenhunghan/bank-mcp-app/commit/8cb19d96ecc9f7e96d7cc6ea9a0c7c1f440e6f16))

## [0.3.0](https://github.com/chenhunghan/bank-mcp-app/compare/bank-mcp-app-v0.2.0...bank-mcp-app-v0.3.0) (2026-12-25)


### Features

* assistants may look at your accounts on their own and in routines you set up, and are told to bring up what matters ([60ce91e](https://github.com/chenhunghan/bank-mcp-app/commit/60ce91e3430415399375c2ef5852372680c1da2f))


### Bug Fixes

* “Disconnect” on a page that was open for long never ends another bank ([60ce91e](https://github.com/chenhunghan/bank-mcp-app/commit/60ce91e3430415399375c2ef5852372680c1da2f))
* a bank that's disconnected stays away, also while its renewal is finishing ([60ce91e](https://github.com/chenhunghan/bank-mcp-app/commit/60ce91e3430415399375c2ef5852372680c1da2f))
* a history whose last page came too late isn't taken for whole ([60ce91e](https://github.com/chenhunghan/bank-mcp-app/commit/60ce91e3430415399375c2ef5852372680c1da2f))
* accounts in two currencies under one number are both there, and never mixed up ([60ce91e](https://github.com/chenhunghan/bank-mcp-app/commit/60ce91e3430415399375c2ef5852372680c1da2f))
* before anything has been fetched, the answer doesn't say that nothing is on the way ([60ce91e](https://github.com/chenhunghan/bank-mcp-app/commit/60ce91e3430415399375c2ef5852372680c1da2f))
* closing the settings closes them in every browser ([60ce91e](https://github.com/chenhunghan/bank-mcp-app/commit/60ce91e3430415399375c2ef5852372680c1da2f))
* deleting everything also ends earlier permissions that weren't confirmed before, or says that it couldn't ([60ce91e](https://github.com/chenhunghan/bank-mcp-app/commit/60ce91e3430415399375c2ef5852372680c1da2f))
* don't say that your key isn't accepted any more when only a firewall said no ([19077a5](https://github.com/chenhunghan/bank-mcp-app/commit/19077a5fcdf52b4d16284a9ce7565263546b6798))
* keep working when a page is closed while the server starts ([19077a5](https://github.com/chenhunghan/bank-mcp-app/commit/19077a5fcdf52b4d16284a9ce7565263546b6798))
* of two payments with the same day and amount, the right one is kept ([60ce91e](https://github.com/chenhunghan/bank-mcp-app/commit/60ce91e3430415399375c2ef5852372680c1da2f))
* old payments that have come are kept, whatever happens before the rest has ([60ce91e](https://github.com/chenhunghan/bank-mcp-app/commit/60ce91e3430415399375c2ef5852372680c1da2f))
* on your computer, the page and other assistants needn't wait for a whole history ([60ce91e](https://github.com/chenhunghan/bank-mcp-app/commit/60ce91e3430415399375c2ef5852372680c1da2f))
* payments that couldn't be read are said to be missing until they can ([60ce91e](https://github.com/chenhunghan/bank-mcp-app/commit/60ce91e3430415399375c2ef5852372680c1da2f))
* rent and subscriptions aren't said to have ended when nobody has looked since ([60ce91e](https://github.com/chenhunghan/bank-mcp-app/commit/60ce91e3430415399375c2ef5852372680c1da2f))
* the answers say when a bank's long history didn't come whole ([60ce91e](https://github.com/chenhunghan/bank-mcp-app/commit/60ce91e3430415399375c2ef5852372680c1da2f))
* the page says when Enable Banking didn't confirm that a permission has ended ([60ce91e](https://github.com/chenhunghan/bank-mcp-app/commit/60ce91e3430415399375c2ef5852372680c1da2f))
* two assistants on one computer never bring back a bank that was just disconnected ([60ce91e](https://github.com/chenhunghan/bank-mcp-app/commit/60ce91e3430415399375c2ef5852372680c1da2f))
* what subscriptions cost in a month says those in other currencies too ([60ce91e](https://github.com/chenhunghan/bank-mcp-app/commit/60ce91e3430415399375c2ef5852372680c1da2f))

## [0.2.0](https://github.com/chenhunghan/bank-mcp-app/compare/bank-mcp-app-v0.1.1...bank-mcp-app-v0.2.0) (2026-12-23)


### Features

* a pressed button says that it's working ([#5](https://github.com/chenhunghan/bank-mcp-app/issues/5)) ([c3a86fd](https://github.com/chenhunghan/bank-mcp-app/commit/c3a86fdf59282a0b3d30dd51415e023a3270a058))

## [0.1.1](https://github.com/chenhunghan/bank-mcp-app/compare/bank-mcp-app-v0.1.0...bank-mcp-app-v0.1.1) (2026-12-23)


### Bug Fixes

* let assistants speak the newest protocol, 2026-07-28 ([df3570e](https://github.com/chenhunghan/bank-mcp-app/commit/df3570ea7d632d80b5f02f2b5d76751cbea0b9c6))
* say which application at Enable Banking is meant ([#3](https://github.com/chenhunghan/bank-mcp-app/issues/3)) ([df3570e](https://github.com/chenhunghan/bank-mcp-app/commit/df3570ea7d632d80b5f02f2b5d76751cbea0b9c6))
* tell Muse that access is refreshed at /token too ([df3570e](https://github.com/chenhunghan/bank-mcp-app/commit/df3570ea7d632d80b5f02f2b5d76751cbea0b9c6))

## 0.1.0 (2026-12-23)


### Features

* ask an assistant about your own bank accounts, read-only ([d111c58](https://github.com/chenhunghan/bank-mcp-app/commit/d111c58a88cbc70f54648d8f1574906c4c8bf9ef))
* register with the key's file that Enable Banking's page saves ([#2](https://github.com/chenhunghan/bank-mcp-app/issues/2)) ([36ae1d5](https://github.com/chenhunghan/bank-mcp-app/commit/36ae1d546dd0ab7ff9ead3377e599aeb3a5be419))


### Bug Fixes

* name and group payments that a bank gives without a payee's name ([36ae1d5](https://github.com/chenhunghan/bank-mcp-app/commit/36ae1d546dd0ab7ff9ead3377e599aeb3a5be419))
