# Pending and deferred — fix-automation-delivery-and-builder-2026-12-22-vjpa

| #   | Item                                                                                                                 | Why deferred                              | Where it goes                                                             |
| --- | -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------- |
| P1  | Instagram's exact code for "already sent to this comment" was not found in Meta's documentation ([D6](decisions.md)) | it can only be read from the live service | checked when the first real one is seen; an unknown form behaves as today |
| P2 | Ending many runs in one save asks the chat hook once per person whose chat is open, when `SCALED_SWEEPS_ENABLED` is on and a broadcast waits | deleting an automation does the same on `main`; only a very large account would notice | a hook that takes many contacts at once, for both callers |
