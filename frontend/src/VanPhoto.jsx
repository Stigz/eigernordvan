import large from "./assets/van-sunset-1300.jpg";
import small from "./assets/van-sunset-720.jpg";

export default function VanPhoto({ alt, className = "", sizes = "100vw" }) {
  return <img className={`van-photo ${className}`.trim()} src={large} srcSet={`${small} 720w, ${large} 1300w`} sizes={sizes} width="1300" height="1041" alt={alt} data-no-translate="" />;
}
