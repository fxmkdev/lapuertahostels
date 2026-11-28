import type { Meta, StoryObj } from "@storybook/react";

import { HeroHeadingBlock } from "./hero-heading-block";
import { media } from "~/common/cms-data.builders";

const meta = {
  title: "blocks/Hero Heading Block",
  component: HeroHeadingBlock,
  argTypes: {},
  parameters: {
    layout: "fullscreen",
  },
} satisfies Meta<typeof HeroHeadingBlock>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: {
    blockType: "HeroHeading",
    heading: "Hello, World!",
  },
};

export const WithImage: Story = {
  args: {
    ...Default.args,
    image: media("IMG_6591.jpg"),
  },
};

export const LongHeading: Story = {
  args: {
    ...WithImage.args,
    heading: "Discover the beauty of the Colombian Caribbean",
  },
};

export const WithoutHeading: Story = {
  args: { ...WithImage.args, heading: undefined },
};
