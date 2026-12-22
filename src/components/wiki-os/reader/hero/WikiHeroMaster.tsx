"use client";

import { motion, useReducedMotion } from "motion/react";
import type { WikiHeroProps } from "./types";
import { SculptedEmblemHero } from "./SculptedEmblemHero";

export function WikiHeroMaster(props: WikiHeroProps) {
  const reduceMotion = useReducedMotion();

  return (
    <div className="flex w-full flex-col items-center">
      <div className="w-full">
        <motion.div
          initial={reduceMotion ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
          className="w-full"
        >
          <SculptedEmblemHero {...props} />
        </motion.div>
      </div>
    </div>
  );
}
