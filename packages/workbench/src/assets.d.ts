declare module '*.css';
declare module '*.svg?url' { const url: string; export default url; }

declare module '*.png' { const url: string; export default url; }
declare module '*.webp' { const url: string; export default url; }

declare module '*.mjs?worker&url' { const url:string; export default url; }
