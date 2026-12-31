import { Brand } from "../../ConsoleBrand";
import { DeskBar, DeskProvider } from "../../pages/Desk";
import { PasswordDialog } from "../../pages/PasswordDialog";
import {
  LayoutOutlined,
  RightOutlined,
  LockOutlined,
  LogoutOutlined,
  CustomerServiceOutlined,
  FileDoneOutlined,
  TagsOutlined,
  RobotOutlined,
  WalletOutlined,
  DashboardOutlined,
  AppstoreOutlined,
  SafetyCertificateOutlined,
  ShoppingCartOutlined,
  TeamOutlined,
  UserSwitchOutlined,
  PictureOutlined,
  SoundOutlined
} from "@ant-design/icons";
import { useState, type ReactNode } from "react";
import { Button } from "antd";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { appEnv } from "../../config/env";
import { clearAdminAuthSession, getAdminAuthSession } from "../../services/auth/session";
import { requestAdminLogout } from "../../services/auth/api";
import { type AdminPermission, type AdminRole } from "../../services/auth/types";

type NavItem = {
  key: string;
  label: string;
  icon: ReactNode;
  path?: string;
  permission?: AdminPermission;
  role?: AdminRole;
};

export const AppLayout = () => {
  const [changing, setChanging] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const session = getAdminAuthSession();
  const permissions = session?.profile.permissions ?? [];

  const navItems: NavItem[] = [
    {
      key: "finance",
      label: "财务中心",
      icon: <WalletOutlined />,
      path: "/finance",
      permission: "worker.write"
    },
    {
      key: "overview",
      label: "经营总览",
      icon: <DashboardOutlined />,
      path: "/overview",
      permission: "system_overview.view",
      role: "owner"
    },
    {
      key: "adminManagement",
      label: "管理员管理",
      icon: <SafetyCertificateOutlined />,
      path: "/admin-management",
      permission: "admin.manage",
      role: "owner"
    },
    {
      key: "products",
      label: "商品管理",
      icon: <AppstoreOutlined />,
      path: "/product-management",
      permission: "product.write"
    },
    {
      key: "productCategoryManagement",
      label: "商品大类管理",
      icon: <TagsOutlined />,
      path: "/product-category-management",
      permission: "product.write"
    },
    {
      key: "desk",
      label: "客服工作台",
      icon: <CustomerServiceOutlined />,
      path: "/desk",
      permission: "order.read"
    },
    {
      key: "club",
      label: "工单与运营",
      icon: <FileDoneOutlined />,
      path: "/club",
      permission: "order.read"
    },
    {
      key: "orders",
      label: "订单管理",
      icon: <ShoppingCartOutlined />,
      path: "/order-management",
      permission: "order.read"
    },
    {
      key: "workers",
      label: "打手管理",
      icon: <TeamOutlined />,
      path: "/worker-management",
      permission: "worker.read"
    },
    {
      key: "customerServiceManagement",
      label: "客服管理",
      icon: <UserSwitchOutlined />,
      path: "/customer-service-management",
      permission: "customer_service.write"
    },
    {
      key: "agent",
      label: "AI 客服管理",
      icon: <RobotOutlined />,
      path: "/ai-customer-service",
      permission: "customer_service.write"
    },
    {
      key: "bannerManagement",
      label: "轮播图管理",
      icon: <PictureOutlined />,
      path: "/banner-management",
      permission: "product.write"
    },
    {
      key: "noticeManagement",
      label: "通知管理",
      icon: <SoundOutlined />,
      path: "/notice-management",
      permission: "product.write"
    }
  ];

  const visibleNavItems = navItems.filter((item) => {
    if (item.role && session?.profile.role !== item.role) return false;
    if (!item.permission) return true;
    return permissions.includes(item.permission);
  });

  const handleLogout = () => {
    const refreshToken = session?.refreshToken;
    if (refreshToken) {
      void requestAdminLogout(refreshToken);
    }
    clearAdminAuthSession();
    void navigate("/login", { replace: true });
  };

  const groups = [
    ["业务中心", ["overview", "desk", "orders", "finance", "club"]],
    [
      "商品与内容",
      ["products", "productCategoryManagement", "bannerManagement", "noticeManagement"]
    ],
    ["团队与服务", ["workers", "customerServiceManagement", "agent", "adminManagement"]]
  ] as const;
  const role =
    session?.profile.role === "owner"
      ? "老板"
      : session?.profile.role === "admin"
        ? "管理员"
        : "客服";
  const name = session?.profile.displayName || session?.profile.username || role;
  const active = visibleNavItems.find(
    (item) =>
      item.path &&
      (location.pathname === item.path || location.pathname.startsWith(item.path + "/"))
  );
  return (
    <DeskProvider enabled={!!session?.profile.permissions.includes("order.read")}>
      <div className="ld-shell">
        <aside className="ld-side">
          <Brand />
          <nav aria-label="后台导航">
            {groups.map(([title, keys]) => {
              const entries = keys.flatMap((key) =>
                visibleNavItems.filter((item) => item.key === key)
              );
              return (
                entries.length > 0 && (
                  <section key={title}>
                    <h2>{title}</h2>
                    {entries.map((item) => (
                      <NavLink
                        key={item.key}
                        title={item.label}
                        to={item.path ?? "#"}
                        className={item === active ? "ld-link selected" : "ld-link"}
                      >
                        {item.icon}
                        <span>{item.label}</span>
                      </NavLink>
                    ))}
                  </section>
                )
              );
            })}
          </nav>
          <div className="ld-account">
            <span className="ld-avatar">{name.slice(0, 1)}</span>
            <div>
              {name}
              <small>{role}</small>
            </div>
          </div>
        </aside>
        <main className="ld-main">
          <header className="ld-header">
            <div className="ld-crumb">
              <LayoutOutlined />
              <span>管理后台</span>
              <RightOutlined />
              <b>{active?.label ?? appEnv.appName}</b>
            </div>
            <div className="ld-actions">
              <DeskBar />
              {session && (
                <Button
                  icon={<LockOutlined />}
                  type="text"
                  title="修改密码"
                  onClick={() => setChanging(true)}
                >
                  修改密码
                </Button>
              )}
              <Button type="text" icon={<LogoutOutlined />} title="退出登录" onClick={handleLogout}>
                退出登录
              </Button>
            </div>
          </header>
          {session && changing && (
            <PasswordDialog
              username={session.profile.username}
              remember={session.remember}
              onCancel={() => setChanging(false)}
              onSuccess={() => {
                setChanging(false);
                window.location.reload();
              }}
            />
          )}
          <div className="ld-content">
            <Outlet />
          </div>
        </main>
      </div>
    </DeskProvider>
  );
};
