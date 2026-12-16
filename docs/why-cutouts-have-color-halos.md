# Why Cutouts Have Color Halos: Segmentation vs Alpha Matting vs Color Decontamination

When you remove a background with a neural segmentation model and place the subject over a new color, fine hair and fur often show a pale or tinted rim. Even when the predicted mask looks accurate, the cutout still looks pasted on.

This note explains the physical reason for that halo, how alpha matting and foreground color decontamination differ from segmentation, and what MatteKit Web implements in the browser.

---

## 1. The Compositing Equation

In a real photograph, every boundary pixel $I$ around hair, fur, translucent fabric, or motion blur is a linear combination of the true foreground color $F$ and the original background color $B$, weighted by the foreground coverage (alpha) $\alpha \in [0, 1]$ (Porter & Duff, 1984):

$$I = \alpha F + (1 - \alpha) B$$

When a pixel lies strictly inside the subject ($\alpha = 1$), $I = F$. When a pixel lies strictly in the background ($\alpha = 0$), $I = B$. At a semi-transparent edge ($0 < \alpha < 1$), the observed pixel $I$ contains a fraction $(1 - \alpha) B$ of the old background.

If you take the original photo $I$ and simply assign the segmentation mask as its alpha channel, compositing onto a new background $B_{\text{new}}$ produces:

$$I_{\text{new}} = \alpha I + (1 - \alpha) B_{\text{new}} = \alpha^2 F + \alpha(1 - \alpha) B + (1 - \alpha) B_{\text{new}}$$

The unwanted $\alpha(1 - \alpha) B$ term peaks at $\alpha = 0.5$. That leftover fraction of the old background $B$ is the visible halo around hair and fur.

---

## 2. Three Distinct Problems

| Stage                                | What It Solves                                                                                                                                   | Output                                            |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------- |
| **Semantic / Salient Segmentation**  | Identifies which pixels belong to the subject (often coarse or binary at hair edges).                                                            | Rough or soft mask $\alpha$                       |
| **Alpha Matting / Mask Refinement**  | Refines fractional opacity $\alpha \in [0, 1]$ at fine boundaries, for example using guided image filtering (He et al., 2013) or neural matting. | Accurate alpha matte $\alpha$                     |
| **Foreground Color Decontamination** | Estimates the unmixed foreground color $F$ at pixels where $0 < \alpha < 1$ so the old background $B$ is removed before recompositing.           | Clean foreground $F$ + final cutout $(\alpha, F)$ |

A segmentation model alone only addresses the first row. Even a perfect alpha matte still leaves color halos unless foreground colors are decontaminated.

---

## 3. What MatteKit Web Implements

MatteKit Web (`packages/mattekit`) is a TypeScript and WebGPU port of [MatteKit](https://github.com/tapos-datta/MatteKit) 0.4.0. It does not bundle a segmentation model; it refines any mask you supply and estimates clean foreground colors in **linear light** (`rgba16float` textures):

1. **Mask Preparation (`MaskPreparation`):** Reads mask values directly without sRGB transfer (`automatic`, `red`, or `alpha` channel). Optionally aligns a coarse mask to photo edges with a **Guided Filter** (He et al., 2013), and supports morphological `edge.shift`, `edge.feather`, and color-only `edge.inwardFeather`.
2. **Foreground Color Estimation:**
   - **`ConsistentColors` (default):** Separates confident foreground and background samples, extrapolates smooth background and foreground color fields across the transition band using a multi-scale **Pull-Push** pyramid (Gortler et al., 1996), and solves for clean foreground colors while optionally protecting confident subject interiors (`protectsSubject`).
   - **`BlurFusion`:** A faster two-pass blur-based foreground estimator (`largeBlurSize`, `smallBlurSize`, `colorMaskExponent`, `largePassScale`) based on the Blur Fusion method (Forte, 2021).
3. **Edge Tinting (`EdgeTint`):** Optionally nudges edge chrominance toward nearby opaque subject colors to suppress residual fringe tint.

Because color mixing in cameras happens in linear radiance rather than gamma-encoded sRGB, running color estimation and filtering in linear light avoids darkening and hue shifts along edges.

---

## 4. What MatteKit Does Not Do

- **It does not replace segmentation:** If your input mask includes a twig or blade of grass, MatteKit cleans its edge colors rather than erasing the object.
- **Strong motion blur remains difficult:** When foreground and background mix over a wide blur kernel with no nearby opaque subject pixels of the same hue, parts of the edge can turn gray.

---

## References

- Porter, T., & Duff, T. (1984). _Compositing Digital Images_. SIGGRAPH '84.
- Gortler, S. J., Grzeszczuk, R., Szeliski, R., & Cohen, M. F. (1996). _The Lumigraph_ (Pull-Push hole-filling pyramid). SIGGRAPH '96.
- He, K., Sun, J., & Tang, X. (2013). _Guided Image Filtering_. IEEE Transactions on Pattern Analysis and Machine Intelligence (TPAMI).
- Forte, M. (2021). _Approximate Fast Foreground Colour Estimation_ (Blur Fusion). ICIP 2021.
