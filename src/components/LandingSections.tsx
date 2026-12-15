import { motion } from 'motion/react';
import {
  PlayCircle,
  GitFork,
  BookOpen,
  Send,
  Zap,
  Lock,
  Award,
  Laptop,
} from 'lucide-react';

const EASE_OUT: [number, number, number, number] = [0.16, 1, 0.3, 1];

export function LandingSections() {
  return (
    <div className="space-y-4 sm:space-y-5 pb-[max(2rem,env(safe-area-inset-bottom))] sm:pb-10">
      {/* Soft-Lavender Wide Box: "What You'll Get After Registration?" */}
      <motion.section
        aria-labelledby="deliverables-heading"
        initial={{ opacity: 0, y: 18 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, delay: 0.24, ease: EASE_OUT }}
        className="max-w-[1100px] mx-auto px-4 sm:px-8"
      >
        <div className="rounded-[24px] sm:rounded-[26px] bg-gradient-to-b from-[#F4EEFF] via-[#F7F3FF] to-[#F3ECFF] border border-[#E4D7FF] shadow-[0_14px_38px_-18px_rgba(109,29,242,0.14)] px-4 py-6 sm:px-9 sm:py-8">
          <h2
            id="deliverables-heading"
            className="text-center text-[19px] sm:text-[26px] font-extrabold tracking-tight text-[#121224] text-balance"
          >
            What You&apos;ll Get After Registration?
          </h2>

          {/* Mobile: Symmetrical 2x2 soft-white tiles; Desktop: Open 4-column lavender strip with vertical hairlines */}
          <div className="mt-5 sm:mt-6 grid grid-cols-2 gap-2.5 sm:gap-3.5 lg:grid-cols-4 lg:gap-0 lg:divide-x lg:divide-[#D9C7FF]">
            {[
              {
                icon: PlayCircle,
                title: 'Intro Training',
                subtitle: 'Meta Ads + Claude AI',
              },
              {
                icon: GitFork,
                title: 'Learning Roadmap',
                subtitle: 'Step-by-Step Guide',
              },
              {
                icon: BookOpen,
                title: 'Tools & Prompts',
                subtitle: 'AI Marketing Kit',
              },
              {
                icon: Send,
                title: 'Hiring Interview',
                subtitle: 'Work With SCALYZE',
              },
            ].map((item, idx) => {
              const Icon = item.icon;
              return (
                <motion.div
                  key={item.title}
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{
                    duration: 0.4,
                    delay: 0.3 + idx * 0.05,
                    ease: EASE_OUT,
                  }}
                  whileHover={{ y: -3 }}
                  className="flex flex-col items-center text-center rounded-2xl bg-white/75 border border-[#E6DCFF] px-3 py-4 lg:rounded-none lg:bg-transparent lg:border-0 lg:px-5 lg:py-1.5"
                >
                  <Icon className="h-7 w-7 sm:h-8 sm:w-8 text-[#6D1DF2] stroke-[1.8]" />
                  <div className="mt-2.5 text-[13px] sm:text-[15px] font-bold text-[#121224] leading-tight">
                    {item.title}
                  </div>
                  <div className="mt-1 text-[11px] sm:text-xs text-slate-600 leading-snug">
                    {item.subtitle}
                  </div>
                </motion.div>
              );
            })}
          </div>
        </div>
      </motion.section>

      {/* Clean White 4-Item Trust Strip — Symmetrical 2x2 on mobile, 4-col row on desktop */}
      <motion.section
        aria-label="Program highlights"
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45, delay: 0.38, ease: EASE_OUT }}
        className="max-w-[1100px] mx-auto px-4 sm:px-8"
      >
        <div className="rounded-2xl bg-white border border-[#ECE4FF] shadow-[0_10px_28px_-12px_rgba(109,29,242,0.1)] px-4 py-4 sm:px-8 sm:py-4.5">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-3.5 sm:gap-6">
            {[
              { icon: Zap, label: 'Instant Access' },
              { icon: Lock, label: 'PayU Secured' },
              { icon: Award, label: 'Beginner Friendly' },
              { icon: Laptop, label: 'Laptop Required' },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.label}
                  className="flex items-center justify-start gap-2.5"
                >
                  <Icon className="h-[18px] w-[18px] sm:h-5 sm:w-5 text-[#6D1DF2] shrink-0 stroke-[2]" />
                  <span className="text-[12.5px] sm:text-sm font-semibold text-[#121224] whitespace-nowrap">
                    {item.label}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </motion.section>

      {/* Bottom Legal & Training Disclaimer */}
      <footer className="max-w-[1100px] mx-auto px-4 sm:px-8 pt-2">
        <div className="border-t border-[#E6DDFA] pt-5 text-center">
          <p className="max-w-[880px] mx-auto text-[11px] sm:text-xs text-slate-500 leading-relaxed">
            This site is not part of and/or endorsed by Facebook™. Facebook™ is
            a trademark of Facebook™, Inc. At the end of the training, I’ll be
            making an offer for people who want to have access to a platform
            that will help implement what they learn on the training and more.
            This is completely optional. The training lasts about 90 minutes and
            if you don’t want the platform, you can leave without buying
            anything. The training will be holding nothing back and you’ll be
            able to implement what you learn right away on your own.
          </p>
        </div>
      </footer>
    </div>
  );
}
