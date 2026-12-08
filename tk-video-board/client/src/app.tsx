import React from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';

import { WorkbenchProvider } from '@client/src/context/WorkbenchContext';
import { AppShell } from '@client/src/components/AppShell';
import { CategoryRadarPage } from '@client/src/pages/CategoryRadarPage';
import { CompareVideosPage } from '@client/src/pages/CompareVideosPage';
import { VideoAnalysisPage } from '@client/src/pages/VideoAnalysisPage';
import { AudiencePage } from '@client/src/pages/AudiencePage';
import { PainAnalysisPage } from '@client/src/pages/PainAnalysisPage';
import { RewritePage } from '@client/src/pages/RewritePage';
import { LibraryPage } from '@client/src/pages/LibraryPage';
import { ProductionStatsPage } from '@client/src/pages/ProductionStatsPage';
import { ProductionReviewPage } from '@client/src/pages/ProductionReviewPage';
import { AiVideoStudioPage } from '@client/src/pages/AiVideoStudioPage';
import { AiVideoLibraryPage } from '@client/src/pages/AiVideoLibraryPage';
import NotFound from './pages/NotFound/NotFound';

const RoutesComponent: React.FC = () => {
  return (
    <WorkbenchProvider>
      <Routes>
        <Route element={<AppShell />}>
          <Route index element={<Navigate to="/analysis#sec-overview" replace />} />

          {/* 0. 洞察总盘（跨片雷达 + 双片 A/B 对照） */}
          <Route path="/radar" element={<CategoryRadarPage />} />
          <Route path="/compare" element={<CompareVideosPage />} />

          {/* 1. 原片分析（带标题序号同屏平铺 + 锚点滚动联动） */}
          <Route path="/analysis" element={<VideoAnalysisPage />} />
          <Route path="/analysis/overview" element={<Navigate to="/analysis#sec-overview" replace />} />
          <Route path="/analysis/skeleton" element={<Navigate to="/analysis#sec-skeleton" replace />} />
          <Route path="/analysis/issues" element={<Navigate to="/analysis#sec-issues" replace />} />
          <Route path="/analysis/comments" element={<Navigate to="/analysis#sec-comments" replace />} />

          {/* 2. 观众分析（带标题序号同屏平铺 + 锚点滚动联动） */}
          <Route path="/audience" element={<AudiencePage />} />
          <Route path="/audience/profile" element={<Navigate to="/audience#sec-profile" replace />} />
          <Route path="/audience/insight" element={<Navigate to="/audience#sec-insight" replace />} />

          {/* 3. 痛点分析（带标题序号同屏平铺 + 锚点滚动联动） */}
          <Route path="/pain" element={<PainAnalysisPage />} />
          <Route path="/pain/voc" element={<Navigate to="/pain#sec-voc" replace />} />
          <Route path="/pain/fission" element={<Navigate to="/pain#sec-fission" replace />} />

          {/* 4. 仿写脚本 */}
          <Route path="/rewrite/scripts" element={<RewritePage section="scripts" />} />
          <Route path="/rewrite/modeb" element={<RewritePage section="modeb" />} />

          {/* 5. 爆点素材库（默认按当前单条视频展示骨架母版与高光零件） */}
          <Route path="/library" element={<LibraryPage />} />
          <Route path="/library/skeletons" element={<Navigate to="/library#sec-skeletons" replace />} />
          <Route path="/library/parts" element={<Navigate to="/library#sec-parts" replace />} />
          <Route path="/library/hooks" element={<Navigate to="/library" replace />} />
          <Route path="/library/selling" element={<Navigate to="/library" replace />} />
          <Route path="/library/clips" element={<Navigate to="/library" replace />} />

          {/* 6. 派单拍剪（仿写内容统计表 + 自动汇总复盘表） */}
          <Route path="/production/stats" element={<ProductionStatsPage />} />
          <Route path="/production/review" element={<ProductionReviewPage />} />

          {/* 7. AI生视频（位于派单拍剪下方） */}
          <Route path="/ai-video/studio" element={<AiVideoStudioPage />} />
          <Route path="/ai-video/library" element={<AiVideoLibraryPage />} />
          <Route path="/production/dispatch" element={<Navigate to="/production/stats" replace />} />
          <Route path="/production/studio" element={<Navigate to="/production/stats" replace />} />
          <Route path="/production/publish" element={<Navigate to="/production/stats" replace />} />

          {/* 兼容旧版路由平滑跳转 */}
          <Route path="/review/overview" element={<Navigate to="/production/review" replace />} />
          <Route path="/review/race" element={<Navigate to="/production/review" replace />} />
          <Route path="/review/experiments" element={<Navigate to="/production/review" replace />} />
          <Route path="/overview" element={<Navigate to="/analysis#sec-overview" replace />} />
          <Route path="/breakdown" element={<Navigate to="/analysis#sec-overview" replace />} />
          <Route path="/scripts" element={<Navigate to="/rewrite/scripts" replace />} />
          <Route path="/studio" element={<Navigate to="/production/stats" replace />} />
          <Route path="/publish" element={<Navigate to="/production/stats" replace />} />
          <Route path="/review" element={<Navigate to="/production/review" replace />} />
          <Route path="/assets" element={<Navigate to="/library" replace />} />
        </Route>
        <Route path="*" element={<NotFound />} />
      </Routes>
    </WorkbenchProvider>
  );
};

export default RoutesComponent;