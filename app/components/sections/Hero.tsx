"use client";

import { useRef, useEffect, useState } from "react";
import dynamic from "next/dynamic";

const GlitchText = dynamic(() => import("../ui/GlitchText"), {
  ssr: false,
  loading: () => <span>Eric Kei.</span>,
});
const TechCarousel = dynamic(() => import("../ui/TechCarousel"), {
  ssr: false,
});

/**
 * Home の最初の画面。カードや見出しの枠は置かず、宇宙の背景の上に挨拶だけを載せる。
 * - 見出しは大きく字間を詰め、左揃え。PC では右側を宇宙（3D）に空けておく
 * - 区画の移動は左右キー・数字キー・下部タブ（HomeSections）が担うので、ここに操作は置かない
 */
export default function Top() {
  const [skillsVisible, setSkillsVisible] = useState(false);
  const [showTechCarousel, setShowTechCarousel] = useState(false);

  const carouselTriggerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const t2 = setTimeout(() => setSkillsVisible(true), 700);
    return () => clearTimeout(t2);
  }, []);

  useEffect(() => {
    if (showTechCarousel) return;
    const target = carouselTriggerRef.current;
    if (!target) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setShowTechCarousel(true);
          observer.disconnect();
        }
      },
      { rootMargin: "100px 0px 100px 0px", threshold: 0.01 },
    );

    observer.observe(target);
    return () => observer.disconnect();
  }, [showTechCarousel]);

  return (
    <section id="top" className="relative min-h-screen w-full">
      <div className="relative z-10 mx-auto w-full max-w-7xl px-4 pt-6 sm:px-6 sm:pt-10 lg:px-8 lg:pt-14 short-phone:pt-2">
        {/* 背景のカードは置かない。左端の空の計器表示・マスコットとは重ならないようにする */}
        <div
          data-sonta-avoid=""
          data-sky-avoid=""
          className="hero-greeting px-5 pt-4 pb-7 sm:px-8 sm:pt-5 sm:pb-9 lg:w-fit short-phone:px-4 short-phone:pt-2 short-phone:pb-3"
        >
          <h1 className="enter-rise text-left text-white">
            <span className="block font-mono text-lg font-normal tracking-normal text-green-300 sm:text-2xl short-phone:text-sm">
              <span className="text-[rgb(var(--planet-accent))]">&gt;</span>{" "}
              <span className="title-char">Hello, I&apos;m</span>
            </span>
            <span className="mt-2 flex items-end font-sans text-[clamp(3.25rem,12vw,9.5rem)] leading-[0.88] font-black tracking-[-0.055em] sm:mt-3 short-phone:mt-1 short-phone:text-[2.5rem]">
              <span className="inline-block pb-[0.06em]">
                <GlitchText text="Eric Kei." />
              </span>
              <span
                aria-hidden="true"
                className="hero-cursor ml-[0.06em] font-mono text-[0.5em] leading-none text-[rgb(var(--planet-accent))]"
              >
                _
              </span>
            </span>
          </h1>
        </div>
      </div>

      {/* テックカルーセル（全幅）。見出しは左寄せの計器ラベルと罫線にする */}
      <div className="relative z-10 mt-14 min-h-[320px] w-full sm:mt-20 short-phone:mt-8">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <h2
            className={`tech-carousel-title flex items-center gap-3 font-mono text-lg text-green-100 transition-opacity duration-200 md:text-xl ${
              skillsVisible ? "opacity-100" : "opacity-0"
            }`}
          >
            <span
              data-sonta-avoid=""
              className="rounded-[3px] border border-white/15 bg-[rgb(7_7_11/0.95)] px-2.5 py-1"
            >
              <span className="text-[rgb(var(--planet-accent))]">&gt;</span> My
              Skills
            </span>
            <span aria-hidden="true" className="h-px flex-1 bg-white/15" />
          </h2>
        </div>
        <div ref={carouselTriggerRef} className="min-h-[240px]">
          {showTechCarousel ? (
            <TechCarousel />
          ) : (
            <div className="h-[240px]" aria-hidden="true" />
          )}
        </div>
      </div>
    </section>
  );
}
