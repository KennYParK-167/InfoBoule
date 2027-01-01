import { useEffect } from "react";
import { BrowserRouter, Route, Routes, useLocation } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider } from "./auth";
import { PreferencesProvider } from "./lib/preferences";
import { ToastProvider } from "./lib/toast";
import { AppShell } from "./components/AppShell";
import { HomePage } from "./pages/HomePage";
import { TechnologiesPage } from "./pages/TechnologiesPage";
import { TechnologyPage } from "./pages/TechnologyPage";
import { DocsLayout } from "./pages/DocsLayout";
import { DocOverviewPage } from "./pages/DocOverviewPage";
import { PageReader } from "./pages/PageReader";
import { FavoritesPage } from "./pages/FavoritesPage";
import { HistoryPage } from "./pages/HistoryPage";
import { NotificationsPage } from "./pages/NotificationsPage";
import { ArticlesPage } from "./pages/ArticlesPage";
import { ArticleReader } from "./pages/ArticleReader";
import { SearchPage } from "./pages/SearchPage";
import { LoginPage } from "./pages/LoginPage";
import { RegisterPage } from "./pages/RegisterPage";
import { RecoveryPage } from "./pages/RecoveryPage";
import { AccountPage } from "./pages/AccountPage";
import { PremiumPage } from "./pages/PremiumPage";
import { ProfilePage } from "./pages/ProfilePage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { AdminLayout } from "./admin/AdminLayout";
import { AdminDashboard } from "./admin/AdminDashboard";
import { AdminUsers } from "./admin/AdminUsers";
import { AdminUserDetail } from "./admin/AdminUserDetail";
import { AdminTechnologies } from "./admin/AdminTechnologies";
import { AdminDocumentation } from "./admin/AdminDocumentation";
import { AdminPageEditor } from "./admin/AdminPageEditor";
import { AdminArticles } from "./admin/AdminArticles";
import { AdminArticleEditor } from "./admin/AdminArticleEditor";
import { AdminTaxonomies } from "./admin/AdminTaxonomies";
import { AdminMedia } from "./admin/AdminMedia";
import { AdminComments } from "./admin/AdminComments";
import { AdminPremium } from "./admin/AdminPremium";
import { AdminAudit } from "./admin/AdminAudit";
import { AdminSettings } from "./admin/AdminSettings";
import { AdminIde } from "./admin/ide/AdminIde";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 20_000,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [pathname]);
  return null;
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <ToastProvider>
          <AuthProvider>
            <PreferencesProvider>
            <ScrollToTop />
            <Routes>
              <Route element={<AppShell />}>
                <Route path="/" element={<HomePage />} />
                <Route path="/technologies" element={<TechnologiesPage />} />
                <Route path="/technologies/:slug" element={<TechnologyPage />} />
                <Route path="/docs/:techSlug/:docSlug" element={<DocsLayout />}>
                  <Route index element={<DocOverviewPage />} />
                  <Route path=":chapterSlug/:pageSlug" element={<PageReader />} />
                </Route>
                <Route path="/articles" element={<ArticlesPage />} />
                <Route path="/articles/:slug" element={<ArticleReader />} />
                <Route path="/recherche" element={<SearchPage />} />
                <Route path="/connexion" element={<LoginPage />} />
                <Route path="/inscription" element={<RegisterPage />} />
                <Route path="/recuperation" element={<RecoveryPage />} />
                <Route path="/compte" element={<AccountPage />} />
                <Route path="/favoris" element={<FavoritesPage />} />
                <Route path="/historique" element={<HistoryPage />} />
                <Route path="/notifications" element={<NotificationsPage />} />
                <Route path="/premium" element={<PremiumPage />} />
                <Route path="/@:username" element={<ProfilePage />} />

                <Route path="/admin" element={<AdminLayout />}>
                  <Route index element={<AdminDashboard />} />
                  <Route path="utilisateurs" element={<AdminUsers />} />
                  <Route path="utilisateurs/:id" element={<AdminUserDetail />} />
                  <Route path="technologies" element={<AdminTechnologies />} />
                  <Route path="documentations/:id" element={<AdminDocumentation />} />
                  <Route path="pages/:id" element={<AdminPageEditor />} />
                  <Route path="articles" element={<AdminArticles />} />
                  <Route path="articles/:id" element={<AdminArticleEditor />} />
                  <Route path="taxonomies" element={<AdminTaxonomies />} />
                  <Route path="medias" element={<AdminMedia />} />
                  <Route path="commentaires" element={<AdminComments />} />
                  <Route path="premium" element={<AdminPremium />} />
                  <Route path="audit" element={<AdminAudit />} />
                  <Route path="parametres" element={<AdminSettings />} />
                  <Route path="ide" element={<AdminIde />} />
                </Route>

                <Route path="*" element={<NotFoundPage />} />
              </Route>
            </Routes>
            </PreferencesProvider>
          </AuthProvider>
        </ToastProvider>
      </BrowserRouter>
    </QueryClientProvider>
  );
}
