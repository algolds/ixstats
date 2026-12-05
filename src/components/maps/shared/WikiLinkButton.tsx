import type { ComponentProps, ReactNode } from "react";
import Link from "next/link";
import { OpenNewWindow as ExternalLink } from "iconoir-react";
import { toRouterPath } from "~/lib/base-path";
import { Button } from "~/components/ui/button";

/**
 * In-app wiki pages (WikiOS relative paths like `/wiki/X` or `/projects/ixstates/wiki/X`) open via `Link`;
 * external `http(s)` URLs open in a new tab; protocol-relative (`//`, `/\`) or non-http schemes are rejected.
 */
export const isInternalWikiUrl = (url: string) =>
  url.startsWith("/") && !url.startsWith("//") && !url.startsWith("/\\");

export const isSafeExternalWikiUrl = (url: string) => /^https?:\/\//i.test(url.trim());

/** Plain wiki link: `Link` for in-app pages, a new-tab anchor for safe http(s) URLs, or plain text otherwise. */
export function WikiAnchor({
  href,
  className,
  children,
}: {
  href: string;
  className?: string;
  children: ReactNode;
}) {
  if (isInternalWikiUrl(href)) {
    return (
      <Link href={toRouterPath(href)} className={className}>
        {children}
      </Link>
    );
  }
  if (!isSafeExternalWikiUrl(href)) {
    return <span className={className}>{children}</span>;
  }
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={className}>
      {children}
    </a>
  );
}

/** Wiki article link button; `externalIcon` marks new-tab links with an external-link glyph. */
export function WikiLinkButton({
  url,
  externalIcon,
  children,
  ...buttonProps
}: ComponentProps<typeof Button> & { url: string; externalIcon?: boolean }) {
  if (isInternalWikiUrl(url)) {
    return (
      <Button asChild {...buttonProps}>
        <Link href={toRouterPath(url)}>{children}</Link>
      </Button>
    );
  }
  if (!isSafeExternalWikiUrl(url)) return null;
  return (
    <Button asChild {...buttonProps}>
      <a href={url} target="_blank" rel="noopener noreferrer">
        {children}
        {externalIcon && <ExternalLink aria-hidden />}
      </a>
    </Button>
  );
}
