# eventArc for iPhone

Open EventArc.xcodeproj with Xcode 26 or later. Run pnpm install --frozen-lockfile at the repository root first. The graph build phase uses Node from Homebrew or /usr/local/bin. Choose an iOS 26+ simulator. For a physical device, configure your signing team and a unique bundle identifier.

This first client reads live data from eventarc.vercel.app. Use Team’s profile button for workspace selection, appearance and sign-out. Pull down to refresh lists. Event, task, role and blueprint editing remain on the web.

Sign-in currently uses the existing hosted web flow in WKWebView. Only the eventArc session cookie is used for API requests. Before distribution, move to a system authentication session with a dedicated native authorization flow. No Auth0 client secret belongs in the app.

The build bundles the shared React Flow component and layout worker locally. A separate nonpersistent web view receives only the graph and time zone. No web deployment is needed to update this renderer.
