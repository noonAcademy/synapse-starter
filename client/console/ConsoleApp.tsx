import {
  CalendarClock,
  Database,
  ExternalLink,
  Home,
  Settings,
  TableProperties,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { HeaderFacets } from '../brand/HeaderFacets';
import { pinDocument } from '../brand/preferences';
import { previewHref } from '../workspaceKey';
import { EventsTab } from './EventsTab';
import { GetDataTab } from './GetDataTab';
import { HomeTab } from './HomeTab';
import { SettingsTab } from './SettingsTab';
import { useVerify } from './useVerify';
import { VerifyChip } from './VerifyChip';
import { ViewsTab } from './ViewsTab';

// The workspace-only "Synapse" management console: the builder's surface for connecting to Noon,
// getting data, and inspecting views + events. Hidden in a published deployment (see main.tsx /
// useSynapseMode). The app the builder is shipping lives under client/app/.
const TABS = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'get-data', label: 'Get data', icon: Database },
  { id: 'views', label: 'Views', icon: TableProperties },
  { id: 'events', label: 'Events', icon: CalendarClock },
  { id: 'settings', label: 'Settings', icon: Settings },
] as const;
export type TabId = (typeof TABS)[number]['id'];

// Data-heavy tabs get the full width so wide tables can breathe; prose tabs stay at a readable
// measure, left-aligned under the same nav.
const WIDE_TABS: readonly TabId[] = ['views', 'events'];

export function ConsoleApp() {
  const [active, setActive] = useState<TabId>('home');
  // One verify run, shared by the header chip and the Home tab's checklist.
  const verify = useVerify();

  // The console is English, left-to-right and light, whatever the app's language and theme were
  // in this browser: reset <html> too, so scrollbars and anything outside #root follow.
  useEffect(() => {
    document.title = 'Synapse console';
    pinDocument();
    const html = document.documentElement;
    html.lang = 'en';
    html.dir = 'ltr';
    html.dataset.theme = 'light';
  }, []);

  return (
    <div
      dir="ltr"
      lang="en"
      className="synapse-console min-h-screen overflow-x-hidden bg-surface font-app text-ink [color-scheme:light]"
    >
      <header className="relative z-20 border-b border-line bg-card">
        <HeaderFacets direction="ltr" />
        <div className="relative z-10 mx-auto flex max-w-6xl flex-col gap-4 px-4 py-4 sm:flex-row sm:items-start sm:justify-between sm:px-6">
          <div className="min-w-0">
            <h1 className="text-lg font-semibold">Synapse</h1>
            <p className="text-sm text-ink-muted">Manage your app's connection to Noon data</p>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-2 sm:shrink-0 sm:justify-end">
            {/* The way out to the builder's OWN app. Until their first page exists the workspace
                serves this console at `/`, so without this link the app being built would be
                unreachable until it is deployed. After that `/` is the app and the console lives
                at /synapse-starter, but `?surface=app` still forces the app in either state.
                New tab, so the console stays where it is; the app's /synapse page carries a
                `?surface=console` link back. */}
            <a
              href={previewHref('/?surface=app')}
              target="_blank"
              rel="noreferrer"
              title="Opens your app (not the console) in a new tab, exactly as a deployment serves it — minus the Sign in with Noon gate, which only a deployment mounts."
              className="inline-flex h-10 max-w-full shrink-0 items-center gap-2 rounded-button border border-line bg-card px-3 text-sm font-medium text-ink-muted shadow-raised transition-colors hover:border-primary hover:text-primary-ink focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ink"
            >
              Preview your app <ExternalLink className="size-4" aria-hidden="true" />
            </a>
            {/* Lives in the header so verify state stays visible from every tab. */}
            <VerifyChip state={verify.state} onRerun={verify.run} />
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <nav
          className="flex min-w-0 gap-1 overflow-x-auto border-b border-line py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          aria-label="Console sections"
        >
          {TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActive(tab.id)}
              aria-current={active === tab.id ? 'page' : undefined}
              className={`inline-flex h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-button px-4 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ink ${
                active === tab.id
                  ? 'bg-muted text-primary-ink shadow-raised'
                  : 'text-ink-muted hover:bg-card hover:text-ink'
              }`}
            >
              <tab.icon className="size-4" aria-hidden="true" />
              {tab.label}
            </button>
          ))}
        </nav>

        <main className="py-6">
          <div className={WIDE_TABS.includes(active) ? '' : 'max-w-3xl'}>
            {active === 'home' && <HomeTab onNavigate={setActive} verify={verify.state} />}
            {active === 'get-data' && <GetDataTab onNavigate={setActive} />}
            {active === 'views' && <ViewsTab onNavigate={setActive} />}
            {active === 'events' && <EventsTab />}
            {active === 'settings' && <SettingsTab />}
          </div>
        </main>
      </div>
    </div>
  );
}
