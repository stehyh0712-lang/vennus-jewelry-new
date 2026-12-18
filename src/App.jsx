import { BrowserRouter, Routes, Route, useLocation } from 'react-router-dom'
import Navbar from './components/Navbar'
import Footer from './components/Footer'
import ScrollToTop from './components/ScrollToTop'
import RevealObserver from './components/RevealObserver'
import CartDrawer from './components/CartDrawer'
import { CartProvider } from './context/CartContext'
import Home from './pages/Home'
import Shop from './pages/Shop'
import ProductDetail from './pages/ProductDetail'
import OurStory from './pages/OurStory'
import PearlGuide from './pages/PearlGuide'
import Contact from './pages/Contact'
import NotFound from './pages/NotFound'
import './App.css'

function AnimatedRoutes() {
  const location = useLocation()
  // 只按 pathname 切换——筛选用 searchParams，不应触发整页淡入
  return (
    <main key={location.pathname} className="page-fade">
      <Routes location={location}>
        <Route path="/" element={<Home />} />
        <Route path="/shop" element={<Shop />} />
        <Route path="/shop/:slug" element={<ProductDetail />} />
        <Route path="/our-story" element={<OurStory />} />
        <Route path="/pearl-guide" element={<PearlGuide />} />
        <Route path="/contact" element={<Contact />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </main>
  )
}

function App() {
  return (
    <BrowserRouter basename={import.meta.env.BASE_URL}>
      <CartProvider>
        <ScrollToTop />
        <RevealObserver />
        <Navbar />
        <AnimatedRoutes />
        <Footer />
        <CartDrawer />
      </CartProvider>
    </BrowserRouter>
  )
}

export default App
