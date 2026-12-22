"use client";

import React from "react";
import { motion, type Easing } from "motion/react";
import { Crown, Globe } from "iconoir-react";
import { cn } from "~/lib/utils/cn";

interface MyCountryLogoProps {
  size: "sm" | "lg";
  animated?: boolean;
  className?: string;
}

const sizeConfig = {
  sm: {
    container: "h-8",
    globe: "h-6 w-6",
    crown: "h-4 w-4",
  },
  lg: {
    container: "h-12",
    globe: "h-10 w-10",
    crown: "h-6 w-6",
  },
};

export function MyCountryLogo({ size, animated = true, className }: MyCountryLogoProps) {
  const config = sizeConfig[size];

  const iconVariants = {
    initial: { scale: 1, rotate: 0 },
    hover: {
      scale: 1.05,
      rotate: [0, -2, 2, 0],
      transition: {
        duration: 0.6,
        ease: "easeInOut" as Easing,
        rotate: {
          repeat: Infinity,
          duration: 2,
          ease: "easeInOut" as Easing,
        },
      },
    },
  };

  const crownVariants = {
    initial: { y: 0, scale: 1 },
    hover: {
      y: -2,
      scale: 1.1,
      transition: {
        duration: 0.3,
        ease: "easeOut" as Easing,
      },
    },
  };

  // Elements, not inner components: a component defined here would remount (and reset its
  // hover animation) on every render of the logo.
  const logoIcon = (
    <motion.div
      className="relative flex items-center justify-center"
      variants={animated ? iconVariants : {}}
      initial="initial"
      whileHover={animated ? "hover" : undefined}
    >
      {/* Globe background with gold glow */}
      <div
        className={cn(
          "relative rounded-full",
          "bg-gradient-to-br from-amber-200 to-amber-400",
          "shadow-card",
          "border border-amber-300/50",
          config.globe
        )}
      >
        <Globe className={cn("absolute inset-0 m-auto text-amber-900/80", config.globe)} />
      </div>

      {/* Crown overlay */}
      <motion.div className="absolute -top-1 -right-1" variants={animated ? crownVariants : {}}>
        <div
          className={cn(
            "rounded-full border border-amber-300 bg-amber-400",
            "shadow-card",
            "flex items-center justify-center",
            size === "sm" ? "p-1" : "p-2"
          )}
        >
          <Crown className={cn("text-amber-900", config.crown)} />
        </div>
      </motion.div>
    </motion.div>
  );

  return <div className={cn(config.container, "flex items-center", className)}>{logoIcon}</div>;
}
