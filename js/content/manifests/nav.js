/* One page's copy. Edit it in admin.html, or by hand: keep the object valid JSON. */
ArkManifest.define({
  "id": "nav",
  "title": "Site chrome",
  "route": "/",
  "group": "site",
  "meta": {},
  "fields": {
    "GRID": {
      "label": "Header link: the grid (home)",
      "kind": "line",
      "section": "Header links",
      "value": "Grid"
    },
    "WORKS": {
      "label": "Header link: how it works",
      "kind": "line",
      "section": "Header links",
      "value": "How it works"
    },
    "EXPLORE": {
      "label": "Header link: the explorer",
      "kind": "line",
      "section": "Header links",
      "value": "Explore"
    },
    "NOTES": {
      "label": "Header link: notes (long reading)",
      "kind": "line",
      "section": "Header links",
      "value": "Notes"
    },
    "PRODUCTS": {
      "label": "Header menu: resolutions",
      "kind": "line",
      "section": "Header links",
      "value": "Resolutions"
    },
    "OVERVIEW": {
      "label": "Header link: protocol overview",
      "kind": "line",
      "section": "Header links",
      "value": "Overview"
    },
    "HOW": {
      "label": "Header link: deploy a resolver (/how-deployment-works). The page is named \"Deploy a resolver\"; the header says \"Deploy\" so the row fits at 1440px",
      "kind": "line",
      "section": "Header links",
      "value": "Deploy"
    },
    "RUN": {
      "label": "Header link: get the browser (/download)",
      "kind": "line",
      "section": "Header links",
      "value": "Get FXN Browser"
    },
    "MESH": {
      "label": "Header link: mesh explorer",
      "kind": "line",
      "section": "Header links",
      "value": "Mesh Explorer"
    },
    "ACCOUNT": {
      "label": "Header link: your account",
      "kind": "line",
      "section": "Header links",
      "value": "Account"
    },
    "STATS": {
      "label": "Header link: performance stats",
      "kind": "line",
      "section": "Header links",
      "value": "Stats"
    },
    "RESOLVER": {
      "label": "Header link: what is a resolver",
      "kind": "line",
      "section": "Header links",
      "value": "What is a resolver?"
    },
    "REFERENCES": {
      "label": "Header link: reference resolvers",
      "kind": "line",
      "section": "Header links",
      "value": "Reference resolvers"
    },
    "DEPLOYMENT": {
      "label": "Header link: how deployment works",
      "kind": "line",
      "section": "Header links",
      "value": "Deploy a resolver"
    },
    "THEORY": {
      "label": "Header link: manifest",
      "kind": "line",
      "section": "Header links",
      "value": "Operating model"
    },
    "ABOUT": {
      "label": "Header link: observer",
      "kind": "line",
      "section": "Header links",
      "value": "Overview"
    },
    "DEPLOY": {
      "label": "Header link: deploy a network",
      "kind": "line",
      "section": "Header links",
      "value": "Create or join"
    },
    "DAO": {
      "label": "Header link: governance",
      "kind": "line",
      "section": "Header links",
      "value": "DAO"
    },
    "DOWNLOAD": {
      "label": "Header link: download",
      "kind": "line",
      "section": "Header links",
      "value": "Get FXN Browser"
    },
    "BAR.PRODUCTS": { "label": "Bar menu (owner reference, 2026-11-11): products. Its panel lists Names, The game, Releases and Apps", "kind": "line", "section": "Bar", "value": "Products" },
    "BAR.NETWORK": { "label": "Bar menu: the network. Its panel lists Keepers, Capacity, Chains, Deposits and Network", "kind": "line", "section": "Bar", "value": "Network" },
    "BAR.DEVELOPERS": { "label": "Bar menu: developers. Its panel lists Records and Rules", "kind": "line", "section": "Bar", "value": "Developers" },
    "BAR.RESOURCES": { "label": "Bar menu: resources. Its panel lists Learn and FXN ID", "kind": "line", "section": "Bar", "value": "Resources" },
    "BAR.SKIP": { "label": "The skip link, the first thing the Tab key reaches: it moves focus past the bar to the page", "kind": "line", "section": "Bar", "value": "Skip to content" },
    "BAR.SIGNIN": { "label": "Bar link: sign in", "kind": "line", "section": "Bar", "value": "Sign In" },
    "BAR.ONSITE": { "label": "Products panel: the label of its first row, this site's own product pages (Names, The game, Releases, Apps). The rest of the panel is the family kit's catalog", "kind": "line", "section": "Bar", "value": "On this site" },
    "BAR.SIGNOUT": { "label": "The \"who is here\" menu: its last control. It closes the key in this tab and forgets the details saved on this device", "kind": "line", "section": "Bar", "value": "Sign out" },
    "BAR.SIGNOUT.NOTE": { "label": "The \"who is here\" menu: what Sign out does, shown when the pointer rests on it", "kind": "line", "section": "Bar", "value": "Closes your key in this tab and forgets the details saved on this device. Your FXN ID file is not touched." },
    "BAR.CONNECT": { "label": "/auth, first screen: the filled chip that opens the sign-in card (the dark chip beside it is BAR.INITIATE)", "kind": "line", "section": "Bar", "value": "Connect" },
    "BAR.GATE.LINE": { "label": "/auth, first screen: the one line over the two options. It names the screen and the choice (audit mac12, 2026-11-13)", "kind": "line", "section": "Bar", "value": "Sign in to DEFXN. Connect your FXN ID file, or initiate a new FXN ID." },
    "BAR.GATE.HOME": { "label": "/auth: the quiet link that goes to the home, under the two options and again in the sign-in card after Connect (audits mac15 and mac17, 2026-11-13)", "kind": "line", "section": "Bar", "value": "Back home" },
    "BAR.INITIATE": { "label": "Bar action, filled: opens /auth. Word law: never \"create an identity\"", "kind": "line", "section": "Bar", "value": "Initiate FXN ID" },
    "BRAND.NAME": {
      "label": "Wordmark",
      "kind": "line",
      "section": "Brand",
      "value": "DEFXN"
    },
    "BRAND.TAGLINE": {
      "label": "Line under the wordmark",
      "kind": "line",
      "section": "Brand",
      "value": "SIGNED RECORDS · DEVNET"
    },
    "BACK.ZERO": {
      "label": "Back to home (an arrow is added)",
      "kind": "line",
      "section": "Back button",
      "value": "BACK HOME"
    },
    "BACK.NOTES": {
      "label": "Back to the notes",
      "kind": "line",
      "section": "Back button",
      "value": "NOTES"
    },
    "BACK.THEORY": {
      "label": "Back to the theory",
      "kind": "line",
      "section": "Back button",
      "value": "OPERATING MODEL"
    }
  }
});
