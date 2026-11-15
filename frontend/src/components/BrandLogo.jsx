/** The shared FoodMood mark, including the supplied serving cloche silhouette. */
export default function BrandLogo({ size = 40, className = '', title = 'لوگوی سامانه' }) {
  return (
    <img
      src="/img/logo.png"
      width={size}
      height={size}
      alt={title}
      className={`brand-logo ${className}`.trim()}
      draggable="false"
    />
  );
}
