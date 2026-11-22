import { useEffect, useState, useSyncExternalStore } from 'react';
import Login from './features/session/Login';
import { setUnauthorizedHandler } from './api/client';
import { sessionApi } from './api/session';
import { Button } from './components/ui/primitives';
import Overview from './features/overview/Overview';
import Operations from './features/operations/Operations';
import Shifts from './features/shifts/Shifts';
import Employees from './features/team/Employees';
import Money from './features/bank/Money';
import Categories from './features/settings/Categories';
import { ClubSettings } from './features/settings/Settings';
import { Password } from './features/settings/Password';
import { Devices } from './features/settings/Devices';
import Inventory from './features/team/Inventory';
import OpeningBalances from './features/settings/OpeningBalances';
import { CashFlow } from './features/finance/Reports';
import { Ebitda } from './features/finance/Ebitda';
import Obligations from './features/finance/Obligations';
import './App.css';
import './Console.css';

const primaryTabs = [
  { key: 'overview', label: 'Обзор', component: Overview },
  { key: 'shifts', label: 'Смены', component: Shifts },
  { key: 'operations', label: 'Операции', component: Operations },
] as const;

const reportTabs = [
  { key: 'ebitda', label: 'EBITDA', component: Ebitda },
  { key: 'cash-flow', label: 'ОДДС', component: CashFlow },
] as const;

const secondaryTabs = [
  { key: 'obligations', label: 'Обязательства', component: Obligations },
  { key: 'employees', label: 'Сотрудники', component: Employees },
  { key: 'money', label: 'Банк', component: Money },
  { key: 'inventory', label: 'Инвентаризация', component: Inventory },
] as const;

const settingsTabs = [
  { key: 'settings', label: 'Клуб', component: ClubSettings },
  { key: 'categories', label: 'Категории', component: Categories },
  { key: 'opening-balances', label: 'Стартовые остатки', component: OpeningBalances },
  { key: 'devices', label: 'Устройства кассы', component: Devices },
  { key: 'password', label: 'Пароль', component: Password },
] as const;

const sections = [
  { label: 'Клуб', pages: primaryTabs },
  { label: 'Финансы', pages: [secondaryTabs[2], secondaryTabs[0], ...reportTabs] },
  { label: 'Команда', pages: [secondaryTabs[1], secondaryTabs[3]] },
  { label: 'Настройки', pages: settingsTabs },
] as const;

type Page = (typeof sections)[number]['pages'][number];

function subscribeToAddress(onChange: () => void) {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}


export default function App() {
  // undefined — ещё не знаем, вошли ли; null — не вошли.
  const [user, setUser] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    setUnauthorizedHandler(() => setUser(null));
    sessionApi
      .me()
      .then((me) => setUser(me.username))
      .catch(() => setUser(null));
  }, []);

  if (user === undefined) return null;
  if (user === null) return <Login onLoggedIn={setUser} />;
  return <Workspace user={user} onLoggedOut={() => setUser(null)} />;
}

function Workspace({ user, onLoggedOut }: { user: string; onLoggedOut: () => void }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const hash = useSyncExternalStore(subscribeToAddress, () => window.location.hash);
  const [pageKey, recordId, recordPage] = hash.slice(1).split('/');
  const selectedId = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(recordId ?? '') ? recordId : undefined;
  const section = sections.find(({ pages }) => pages.some(({ key }) => key === pageKey)) ?? sections[0];
  const page: Page = section.pages.find(({ key }) => key === pageKey) ?? section.pages[0];

  const logout = async () => {
    await sessionApi.logout().catch(() => undefined);
    onLoggedOut();
  };

  let content;
  if (page.key === 'overview') {
    content = <Overview />;
  } else if (page.key === 'shifts') {
    const offset = Number(recordPage ?? 0);
    const selectedOffset = Number.isSafeInteger(offset) && offset >= 0 ? offset : 0;
    content = <Shifts selectedId={selectedId} selectedOffset={selectedOffset} />;
  } else if (page.key === 'obligations') {
    content = <Obligations showPayments={recordId === 'payments'} />;
  } else if (page.key === 'operations') {
    content = <Operations selectedId={selectedId} />;
  } else {
    const PageContent = page.component;
    content = <PageContent />;
  }

  return (
    <div className={menuOpen ? 'console console-menu-open' : 'console'}>
      <header className="console-header">
        <Button className="console-menu-toggle" variant="ghost" aria-expanded={menuOpen}
          aria-controls="console-navigation" onClick={() => setMenuOpen((open) => !open)}>
          Разделы
        </Button>
        <a className="console-brand" href="#overview">Смена</a>
        <div className="console-account">
          <span>{user}</span>
          <Button variant="ghost" onClick={logout}>Выйти</Button>
        </div>
      </header>
      <nav id="console-navigation" className="console-sidebar" aria-label="Разделы панели">
        {sections.map(({ label, pages }) => (
          <div className="console-nav-group" key={label}>
            <span>{label}</span>
            {pages.map(({ key, label: pageLabel }) => (
              <a key={key} href={`#${key}`} aria-current={key === page.key ? 'page' : undefined}
                onClick={() => setMenuOpen(false)}>{pageLabel}</a>
            ))}
          </div>
        ))}
      </nav>
      <main className="console-content" key={page.key}>
        <h1>{page.label}</h1>
        {content}
      </main>
    </div>
  );
}
