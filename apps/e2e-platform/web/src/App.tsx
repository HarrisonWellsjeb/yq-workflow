import { NavLink, Route, Routes } from 'react-router-dom';
import { CaseList } from './pages/CaseList';
import { CaseEditor } from './pages/CaseEditor';
import { SuiteList } from './pages/SuiteList';
import { RunList } from './pages/RunList';
import { RunDetail } from './pages/RunDetail';
import { Import } from './pages/Import';
import { Settings } from './pages/Settings';
import { cn } from './lib/utils';

const navItems = [
  { to: '/cases', label: '用例管理' },
  { to: '/suites', label: '测试套件' },
  { to: '/runs', label: '执行历史' },
  { to: '/import', label: '导入' },
  { to: '/settings', label: '设置' },
];

export const App = () => (
  <div className="flex h-screen">
    <aside className="flex w-56 flex-col border-r bg-muted/30">
      <div className="flex h-14 items-center border-b px-4">
        <span className="text-sm font-bold">E2E 测试平台</span>
      </div>
      <nav className="flex flex-col gap-1 p-2">
        {navItems.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            className={({ isActive }) =>
              cn(
                'rounded-md px-3 py-2 text-sm font-medium transition-colors',
                isActive
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground',
              )
            }
          >
            {item.label}
          </NavLink>
        ))}
      </nav>
    </aside>
    <main className="flex-1 overflow-auto p-6">
      <Routes>
        <Route path="/" element={<CaseList />} />
        <Route path="/cases" element={<CaseList />} />
        <Route path="/cases/:id" element={<CaseEditor />} />
        <Route path="/suites" element={<SuiteList />} />
        <Route path="/runs" element={<RunList />} />
        <Route path="/runs/:id" element={<RunDetail />} />
        <Route path="/import" element={<Import />} />
        <Route path="/settings" element={<Settings />} />
      </Routes>
    </main>
  </div>
);
