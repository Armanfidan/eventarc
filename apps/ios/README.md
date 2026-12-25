# eventArc for iPhone

Open EventArc.xcodeproj with Xcode 26 or later. Run pnpm install --frozen-lockfile at the repository root first. The graph build phase uses Node from Homebrew or /usr/local/bin. Choose an iOS 26+ simulator. For a physical device, configure your signing team and a unique bundle identifier.

This client uses the live API at eventarc.vercel.app. Changes made from the phone affect your shared workspace. Use Team’s profile button for workspace selection, appearance and sign-out. Pull down to refresh lists. In Events, use + to create a draft from a published blueprint. The event menu contains publishing and schedule controls. Tap a task or graph node for the task sheet. Save checklist changes before completing work. Blueprint and role editing remain on the web.

Sign-in currently uses the existing hosted web flow in WKWebView. Only the eventArc session cookie is used for API requests. Before distribution, move to a system authentication session with a dedicated native authorization flow. No Auth0 client secret belongs in the app.

The build bundles the shared React Flow component and layout worker locally. A separate nonpersistent web view receives only the graph and time zone. No web deployment is needed to update this renderer.
