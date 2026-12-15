import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[#f7f8fa] p-4">
      <div className="flex max-w-md flex-col items-center rounded-xl border border-[#e4e4e7] bg-white px-10 py-12 text-center shadow-xs">
        <span className="font-studio-mono rounded-md bg-[#f4f5f7] px-2.5 py-1 text-xs font-medium text-[#71717a]">
          404
        </span>
        <h1 className="mt-4 text-xl font-semibold text-[#18181b]">页面未找到</h1>
        <p className="mt-2 text-sm text-[#71717a]">
          返回 Moot 产研工作台，查看当前项目的工作项看板、PRD 文档与系统架构。
        </p>
        <Link
          href="/"
          className="mt-6 inline-flex items-center rounded-md bg-[#3f76ff] px-4 py-2 text-sm font-medium text-white transition hover:bg-[#2d63eb]"
        >
          返回工作台
        </Link>
      </div>
    </div>
  );
}
