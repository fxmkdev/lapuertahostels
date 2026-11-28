import type { Meta, StoryObj } from "@storybook/react";

import { Banner } from "./banner";
import { allModes } from "../../.storybook/modes";
import { callToAction2 } from "~/common/cms-data.builders";

const meta = {
  title: "layout/Banner",
  component: Banner,
  argTypes: {},
  parameters: {
    chromatic: {
      modes: {
        "viewport-small-mobile": allModes["viewport-small-mobile"],
        "viewport-large-mobile": allModes["viewport-large-mobile"],
        "brand-aqua": allModes["brand-aqua"],
        "brand-azul": allModes["brand-azul"],
      },
    },
    layout: "fullscreen",
  },
} satisfies Meta<typeof Banner>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: {
    id: "1",
    createdAt: "2021-09-01T00:00:00Z",
    updatedAt: "2021-09-01T00:00:00Z",
    message: "Travel before 20 September and get 20% off!",
    cta: callToAction2("Book Now"),
  },
};

export const WithoutCallToAction: Story = {
  args: {
    ...Default.args,
    cta: undefined,
  },
};

export const ShortMessage: Story = {
  args: {
    ...Default.args,
    id: "mobile-short",
    message: "This is a banner.",
    cta: callToAction2("Book Now"),
  },
};

export const LongSpanishLabel: Story = {
  args: {
    ...Default.args,
    id: "mobile-spanish",
    message: "Descubre Santa Marta y disfruta de nuestras ofertas especiales.",
    cta: callToAction2("Reserva ahora tu próxima estancia con nosotros"),
  },
};
