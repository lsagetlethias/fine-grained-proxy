import { Layout } from "./layout.tsx";
import { assetUrl } from "./asset-version.ts";
import { PageFooter, PageHeader } from "./config/page-chrome.tsx";
import { NameSection, PresetSection, TargetSection } from "./config/form-identity.tsx";
import {
  AuthModeSection,
  CustomHeadersSection,
  ScalingoAddonSection,
  ScalingoAppsSection,
  TokenSection,
} from "./config/form-auth.tsx";
import { ScopesSection, TestScopeSection } from "./config/form-scopes.tsx";
import { IpFiltersSection } from "./config/form-ip-filters.tsx";
import { ByokSection, GenerateSection, TtlSection } from "./config/form-delivery.tsx";
import { ErrorBanner, ResultSection } from "./config/result.tsx";
import { Sidebar } from "./config/sidebar.tsx";
import type { SeenAddress } from "./config/ip-seen.ts";

export function ConfigPage({
  commitHash = "dev",
  seenAddress = { state: "unknown" },
}: {
  commitHash?: string;
  seenAddress?: SeenAddress;
}) {
  return (
    <Layout>
      <PageHeader />

      <main>
        <div class="grid grid-cols-1 lg:grid-cols-5 gap-8">
          <div class="lg:col-span-3">
            <form id="fgp-form" class="space-y-6" autocomplete="off">
              <NameSection />
              <PresetSection />
              <TargetSection />
              <AuthModeSection />
              <CustomHeadersSection />
              {/* Token avant le bloc Scalingo : c'est le prerequis du bloc entier, et les
                  deux modes Scalingo suivent alors la meme sequence credential puis action. */}
              <TokenSection />
              <ScalingoAddonSection />
              <ScalingoAppsSection />
              <ScopesSection />
              {/* Meme famille que les scopes : ce que le blob autorise. */}
              <IpFiltersSection seen={seenAddress} />
              <TtlSection />
              <ByokSection />
              <GenerateSection seen={seenAddress} />
              <TestScopeSection />
            </form>

            <ResultSection />

            <ErrorBanner />

            <script defer src={assetUrl("/static/client.js")} />
          </div>

          <Sidebar />
        </div>
      </main>

      <PageFooter commitHash={commitHash} />
    </Layout>
  );
}
