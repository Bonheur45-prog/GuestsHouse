import type { ReactNode } from 'react';
import { Page, PageHeader, type Crumb } from './Page';
import { Panel } from './Panel';
import s from './Page.module.css';

/**
 * One record (a stay, a guest) shown either in the side panel, on top of the screen the person
 * is working on, or as its own page with an address that can be shared and reopened. The
 * content is the same; on a page the aside sits beside it on a wide screen.
 */
export function DetailFrame({
  page,
  title,
  subtitle,
  onClose,
  headerExtra,
  footer,
  aside,
  wide,
  children,
}: {
  /** Shown as a page with these crumbs; otherwise as a side panel. */
  page?: { crumbs: Crumb[] } | null;
  title: string;
  subtitle?: ReactNode;
  onClose: () => void;
  headerExtra?: ReactNode;
  footer?: ReactNode;
  aside?: ReactNode;
  wide?: boolean;
  children: ReactNode;
}) {
  if (!page) {
    return (
      <Panel title={title} subtitle={subtitle} onClose={onClose} headerExtra={headerExtra} footer={footer} wide={wide}>
        {children}
        {aside}
      </Panel>
    );
  }
  return (
    <Page>
      <PageHeader
        crumbs={page.crumbs}
        title={title}
        meta={subtitle}
        actions={
          headerExtra || footer ? (
            <>
              {headerExtra}
              {footer}
            </>
          ) : undefined
        }
      />
      <div className={aside ? s.detail : s.detailSingle}>
        <div className={s.detailMain}>{children}</div>
        {aside ? <aside className={s.detailMain}>{aside}</aside> : null}
      </div>
    </Page>
  );
}
