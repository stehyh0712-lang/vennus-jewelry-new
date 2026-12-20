import { Navigate, Outlet, Route, Routes } from 'react-router-dom'
import { AdminAuthProvider } from './AdminAuthContext'
import { useAdminAuth } from './adminAuth'
import AdminLayout from './AdminLayout'
import Login from './pages/Login'
import Dashboard from './pages/Dashboard'
import Products from './pages/Products'
import ProductDetail from './pages/ProductDetail'
import ProductForm from './pages/ProductForm'
import Categories from './pages/Categories'
import Inventory from './pages/Inventory'
import Orders from './pages/Orders'
import Payments from './pages/Payments'
import Customers from './pages/Customers'
import Finance from './pages/Finance'
import AuditLog from './pages/AuditLog'
import Settings from './pages/Settings'
import './admin.css'

function ProtectedRoute() {
  const { admin, ready } = useAdminAuth()
  if (!ready) return <div className="admin-boot">Preparing console…</div>
  if (!admin) return <Navigate to="/admin/login" replace />
  return <Outlet />
}

export default function AdminApp() {
  return (
    <AdminAuthProvider>
      <Routes>
        <Route path="/admin/login" element={<Login />} />
        <Route element={<ProtectedRoute />}>
          <Route element={<AdminLayout />}>
            <Route path="/admin" element={<Navigate to="/admin/dashboard" replace />} />
            <Route path="/admin/dashboard" element={<Dashboard />} />
            <Route path="/admin/products" element={<Products />} />
            <Route path="/admin/products/new" element={<ProductForm />} />
            <Route path="/admin/products/:id" element={<ProductDetail />} />
            <Route path="/admin/products/:id/edit" element={<ProductForm />} />
            <Route path="/admin/categories" element={<Categories />} />
            <Route path="/admin/inventory" element={<Inventory />} />
            <Route path="/admin/orders" element={<Orders />} />
            <Route path="/admin/payments" element={<Payments />} />
            <Route path="/admin/customers" element={<Customers />} />
            <Route path="/admin/finance" element={<Finance />} />
            <Route path="/admin/audit" element={<AuditLog />} />
            <Route path="/admin/settings" element={<Settings />} />
          </Route>
        </Route>
        <Route path="*" element={<Navigate to="/admin/dashboard" replace />} />
      </Routes>
    </AdminAuthProvider>
  )
}
