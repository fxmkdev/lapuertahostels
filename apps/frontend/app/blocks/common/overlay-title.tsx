import type { RichTextHeadingProps } from "~/common/heading";
import { RichTextHeading } from "~/common/heading";
import { Button } from "../../common/button";
import { cn } from "../../common/cn";
import type { MouseEventHandler } from "react";
import type { RichTextObject } from "@lapuertahostels/rich-text";
import { PageLink } from "~/common/page-link";
import { RichTextParagraph } from "~/common/paragraph";
import type { Page } from "@lapuertahostels/payload-types";
import { isEmptyRichText } from "~/common/rich-text";

type OverlayTitleType = NonNullable<
  (NonNullable<Page["hero"]>[number] & {
    blockType: "HeroVideo";
  })["overlayTitle"]
>;

export type OverlayTitleProps = Pick<
  OverlayTitleType,
  "text" | "supportingText" | "cta" | "position" | "overlay"
> & {
  onMouseEnter?: MouseEventHandler<HTMLDivElement>;
  onMouseLeave?: MouseEventHandler<HTMLDivElement>;
  headingLevel: number;
};

export function OverlayTitle({
  headingLevel,
  text,
  supportingText,
  position = "center",
  cta,
  overlay = "moderate",
  onMouseEnter,
  onMouseLeave,
}: OverlayTitleProps) {
  const supportingContent = supportingText as unknown as
    | RichTextObject
    | undefined;
  const hasSupportingText = !isEmptyRichText(supportingContent);
  return (
    <>
      <div
        className={cn("pointer-events-none absolute inset-0 bg-black", {
          "opacity-15": overlay === "subtle",
          "opacity-20": overlay === "moderate",
          "opacity-25": overlay === "intense",
        })}
      />
      <div
        className={cn(
          "pointer-events-none relative grid min-w-0 p-4 pb-[var(--overlay-bottom,1rem)] md:p-8 md:pb-[var(--overlay-bottom,2rem)]",
          {
            "items-start justify-items-start": position === "top-left",
            "items-start justify-items-end text-right":
              position === "top-right",
            "items-end justify-items-start": position === "bottom-left",
            "items-end justify-items-end text-right":
              position === "bottom-right",
            "items-center justify-items-center text-center":
              position === "center" || !position,
          },
        )}
      >
        <div
          className="pointer-events-auto w-full max-w-xl min-w-0 [overflow-wrap:anywhere] md:w-auto"
          onMouseEnter={onMouseEnter}
          onMouseLeave={onMouseLeave}
        >
          <RichTextHeading
            as={`h${headingLevel}` as RichTextHeadingProps["as"]}
            size="extra-large"
            variant="white"
            textShadow
            className="max-md:text-[2.25rem] max-md:leading-[1.25] sm:max-md:text-[2.5rem]"
          >
            {text as RichTextObject | undefined}
          </RichTextHeading>
          {hasSupportingText && (
            <RichTextParagraph
              size="extra-large"
              variant="white"
              textShadow
              className="mt-4 max-md:text-base md:mt-6"
            >
              {supportingContent}
            </RichTextParagraph>
          )}
          {cta?.show && (
            <Button
              as={PageLink}
              link={cta.link}
              size="large"
              variant={cta.variant || "primary"}
              blackShadow
              className={cn(
                hasSupportingText ? "mt-6 md:mt-10" : "mt-4 md:mt-6",
              )}
            >
              {cta.label}
            </Button>
          )}
        </div>
      </div>
    </>
  );
}
