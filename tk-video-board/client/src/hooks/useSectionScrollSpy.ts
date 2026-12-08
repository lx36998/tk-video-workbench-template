import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { useWorkbench } from '@client/src/context/WorkbenchContext';

/**
 * 监听页面 hash 与各带序号锚点段落的可见性，实时同步左侧子导航高亮
 */
export function useSectionScrollSpy(sectionIds: readonly string[]): void {
  const { setActiveSectionId } = useWorkbench();
  const location = useLocation();
  const idsKey = sectionIds.join('|');

  useEffect(() => {
    const hashId = location.hash ? location.hash.slice(1) : '';
    const targetId = hashId && sectionIds.includes(hashId) ? hashId : sectionIds[0];
    if (targetId) {
      setActiveSectionId(targetId);
    }

    if (hashId && sectionIds.includes(hashId)) {
      const timer = window.setTimeout(() => {
        const el = document.getElementById(hashId);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      }, 80);
      return () => window.clearTimeout(timer);
    }
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname, location.hash, idsKey]);

  useEffect(() => {
    if (sectionIds.length === 0 || typeof IntersectionObserver === 'undefined') return undefined;

    const visibleMap = new Map<string, number>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            visibleMap.set(entry.target.id, entry.intersectionRatio);
          } else {
            visibleMap.delete(entry.target.id);
          }
        }
        // 优先选中文档顺序中当前处于视口上方的第一个可见章节
        for (const id of sectionIds) {
          if (visibleMap.has(id)) {
            setActiveSectionId(id);
            break;
          }
        }
      },
      {
        rootMargin: '-120px 0px -55% 0px',
        threshold: [0.01, 0.15, 0.4],
      },
    );

    const els: Element[] = [];
    for (const id of sectionIds) {
      const el = document.getElementById(id);
      if (el) {
        observer.observe(el);
        els.push(el);
      }
    }

    return () => {
      for (const el of els) observer.unobserve(el);
      observer.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsKey, setActiveSectionId]);
}