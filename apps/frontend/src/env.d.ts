declare const __ZIMAGE_ASSET_NAMESPACE__: string;
declare const __ZIMAGE_PUBLIC_IMAGE_BASE__: string;
declare const __ZIMAGE_COMPATIBILITY__: unknown;
declare module '*.css';
// Type-only facade for the retained relative legacy captcha source seen by tsc.
// Vite aliases that source to auth-captcha.tsx; next/script stays forbidden in
// the browser graph and no runtime Script shim is provided.
declare module 'next/script' {
  const Script: import('react').ComponentType<{
    id?: string;
    src: string;
    strategy?: 'afterInteractive' | 'beforeInteractive' | 'lazyOnload' | 'worker';
    onReady?: () => void;
    onError?: (error: unknown) => void;
  }>;
  export default Script;
}
