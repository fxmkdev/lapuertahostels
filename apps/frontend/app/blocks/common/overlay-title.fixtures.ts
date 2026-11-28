import {
  bold,
  paragraph,
  richTextRoot,
  text,
} from "@lapuertahostels/rich-text";
import { callToAction } from "~/common/cms-data.builders";
import type { OverlayTitleProps } from "./overlay-title";

type OverlayContent = Pick<
  OverlayTitleProps,
  "text" | "supportingText" | "cta"
>;

export const longEnglishOverlay: OverlayContent = {
  text: richTextRoot(
    paragraph(text("Discover unforgettable adventures")),
    paragraph(text("in the "), bold("Colombian Caribbean")),
  ) as OverlayTitleProps["text"],
  supportingText: richTextRoot(
    paragraph(
      text(
        "Explore beautiful beaches, discover mountain trails, and meet fellow travellers. Book directly with us to plan your next adventure.",
      ),
    ),
  ) as OverlayTitleProps["supportingText"],
  cta: callToAction("Explore adventures and book your next stay", "primary"),
};

export const longSpanishOverlay: OverlayContent = {
  text: richTextRoot(
    paragraph(text("Descubre experiencias inolvidables")),
    paragraph(text("en el "), bold("Caribe colombiano")),
  ) as OverlayTitleProps["text"],
  supportingText: richTextRoot(
    paragraph(
      text(
        "Explora playas increíbles, descubre senderos de montaña y conoce a viajeros de todo el mundo. Reserva directamente con nosotros y prepara tu próxima aventura.",
      ),
    ),
  ) as OverlayTitleProps["supportingText"],
  cta: callToAction(
    "Descubre nuestras experiencias y reserva tu próxima aventura",
    "primary",
  ),
};
