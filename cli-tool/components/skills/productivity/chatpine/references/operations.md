# Support site setup

Use list_sites and list_page first. Confirm the site, owner and any plan cost. If necessary, run create_site with {"title":"Maple Shop","name":"Sam","team":"Maple","lang":"en","requestId":"REPLACE_WITH_UUID","confirmed":true}. Keep the same random UUID when recovering a lost response. Supply name and team for the first workspace. A plan limit requires owner action. Never create another account to bypass it.

Use get_site with {"id":"SITE_ID"}. To rename, run update_site with id, rev, expectedTitle, title and confirmed:true. Refresh after every change.

- list_origins takes id. After approval use add_origin or remove_origin with {"id":"SITE_ID","origin":"https://shop.example.com","confirmed":true}. Removing a domain interrupts service. Only use an exact scheme, host and optional port.
- get_widget_config takes id. Show the change first. update_widget_config immediately changes the public widget. Example payload {"id":"SITE_ID","rev":4,"patch":{"welcome":"How can we help?","color":"#16534d","launcher":{"side":"right"}},"confirmed":true}. Preserve unrelated settings. Check locale-specific greetings and quick replies.
- update_ai_settings changes the draft only. Example {"id":"SITE_ID","rev":5,"patch":{"style":"Use short sentences.","triggers":"refund,chargeback"}}. Review and test the handoff before publishing the entire draft.
- get_install takes id and optional lang (en, zh, es, pt-BR, ja, de or fr) for the visitor page. Match the target page language independently of the owner’s browser. It returns the public integration code. Follow [installation](installation.md). Capture the start time in epoch milliseconds before loading the intended page. Then verify_installation with id, origin and since. Check allowed and verifiedSince plus visible browser behavior. A recent load alone cannot establish that the answers are correct.
