import type { Meta, StoryObj } from "@storybook/react";
import type { OverlayTitleProps } from "./overlay-title";
import { OverlayTitle } from "./overlay-title";
import {
  bold,
  paragraph,
  richTextRoot,
  text,
} from "@lapuertahostels/rich-text";
import { callToAction, media } from "~/common/cms-data.builders";
import { SlideImage } from "../slides-block/slide-image";
import {
  longEnglishOverlay,
  longSpanishOverlay,
} from "./overlay-title.fixtures";

const meta = {
  component: OverlayTitle,
  title: "blocks/common/OverlayTitle",
  argTypes: {},
  parameters: {
    layout: "fullscreen",
  },
  decorators: [
    (Story) => (
      <div className="relative grid min-h-screen">
        <div className="absolute inset-0">
          <SlideImage media={media("david-hertle-3YCkAhD--Ic-unsplash.jpg")} />
        </div>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof OverlayTitle>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: {
    text: richTextRoot(
      paragraph(text("This is")),
      paragraph(text("an "), bold("Overlay Title")),
    ) as unknown as OverlayTitleProps["text"],
    cta: callToAction("Click me", "primary"),
    headingLevel: 2,
  },
};

export const PositionTopLeft: Story = {
  args: {
    ...Default.args,
    position: "top-left",
  },
};

export const PositionTopRight: Story = {
  args: {
    ...Default.args,
    position: "top-right",
  },
};

export const PositionBottomRight: Story = {
  args: {
    ...Default.args,
    position: "bottom-right",
  },
};

export const PositionBottomLeft: Story = {
  args: {
    ...Default.args,
    position: "bottom-left",
  },
};

export const OverlaySubtle: Story = {
  args: {
    ...Default.args,
    overlay: "subtle",
  },
};

export const OverlayIntense: Story = {
  args: {
    ...Default.args,
    overlay: "intense",
  },
};

export const WithSupportingText: Story = {
  args: {
    ...Default.args,
    supportingText: richTextRoot(
      paragraph(text("Book through us and get one night for free.")),
    ) as unknown as OverlayTitleProps["supportingText"],
    position: "bottom-right",
    overlay: "intense",
  },
};

export const WithoutCallToAction: Story = {
  args: {
    ...Default.args,
    position: "bottom-left",
    cta: undefined,
  },
};

export const LongEnglish: Story = {
  args: { ...Default.args, ...longEnglishOverlay, position: "center" },
};

export const EmptySupportingText: Story = {
  args: {
    ...Default.args,
    supportingText: richTextRoot(
      paragraph(text("")),
    ) as OverlayTitleProps["supportingText"],
  },
};

export const LongSpanish: Story = {
  args: { ...Default.args, ...longSpanishOverlay, position: "center" },
};

export const LongEnglishTopLeft: Story = {
  args: { ...LongEnglish.args, position: "top-left" },
};
export const LongEnglishTopRight: Story = {
  args: { ...LongEnglish.args, position: "top-right" },
};
export const LongEnglishBottomLeft: Story = {
  args: { ...LongEnglish.args, position: "bottom-left" },
};
export const LongEnglishBottomRight: Story = {
  args: { ...LongEnglish.args, position: "bottom-right" },
};
export const LongSpanishTopLeft: Story = {
  args: { ...LongSpanish.args, position: "top-left" },
};
export const LongSpanishTopRight: Story = {
  args: { ...LongSpanish.args, position: "top-right" },
};
export const LongSpanishBottomLeft: Story = {
  args: { ...LongSpanish.args, position: "bottom-left" },
};
export const LongSpanishBottomRight: Story = {
  args: { ...LongSpanish.args, position: "bottom-right" },
};

export const LongUnbrokenText: Story = {
  args: {
    ...Default.args,
    text: richTextRoot(
      paragraph(text("DiscoverUnforgettableCaribbeanAdventuresTogether")),
    ) as OverlayTitleProps["text"],
    cta: callToAction(
      "ReservaTuPróximaAventuraEnElCaribeColombiano",
      "primary",
    ),
    position: "center",
  },
};
